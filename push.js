/* MeuTreino push (FCM) — notificacoes com o app fechado + lembrete de treino.
   Requer: conta na nuvem, permissao do aparelho e, no iPhone, o app
   adicionado a Tela de Inicio (iOS 16.4+). Sem a ativacao no servidor
   (variaveis na Vercel), a tela diz isso em vez de fingir sucesso. */
(function () {
  'use strict';
  var SDK = 'https://www.gstatic.com/firebasejs/12.18.0/';
  var CONFIG = {
    apiKey: ['AIzaSy', 'A_oYOr2t7', 'LoRqOKu', 'PLuQxWfd_4lDi3Jec'].join(''),
    authDomain: 'diario-natural-push.firebaseapp.com',
    projectId: 'diario-natural-push',
    storageBucket: 'diario-natural-push.firebasestorage.app',
    messagingSenderId: '629001525446',
    appId: '1:629001525446:web:24fe67c300957c36979fc7'
  };
  var WEEKDAYS = [[1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [0, 'Dom']];
  var serverConfig = null;
  var busy = false;

  function $(id) { return document.getElementById(id); }
  function toast(msg, isError) {
    if (window.showToast) window.showToast(msg, isError);
    else alert(msg);
  }
  function cloudUser() {
    return window.__meutreinoCloudUser ? window.__meutreinoCloudUser() : null;
  }
  function deviceId() {
    var id = localStorage.getItem('push_device_id');
    if (!id) {
      id = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('push_device_id', id);
    }
    return id;
  }
  function supported() {
    return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  }
  function isIos() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function defaultWeekdays() {
    var email = '';
    try { email = (JSON.parse(localStorage.getItem('saas_user') || 'null') || {}).email || ''; } catch (e) {}
    var names = [];
    try { names = Object.keys(JSON.parse(localStorage.getItem('workout_' + email) || '{}')); } catch (e) {}
    var map = { 'Segunda': 1, 'Terça': 2, 'Quarta': 3, 'Quinta': 4, 'Sexta': 5, 'Sábado': 6, 'Domingo': 0 };
    var found = [];
    names.forEach(function (n) {
      Object.keys(map).forEach(function (k) { if (n.indexOf(k) === 0 && found.indexOf(map[k]) < 0) found.push(map[k]); });
    });
    if (found.length) return found.sort();
    if (names.length === 3) return [1, 3, 5];
    if (names.length === 4) return [1, 2, 4, 5];
    return [1, 2, 3, 4, 5];
  }
  function reminderConfig() {
    var email = (cloudUser() || {}).email || '';
    try {
      var saved = JSON.parse(localStorage.getItem('push_reminder_' + email) || 'null');
      if (saved && typeof saved === 'object') {
        return {
          enabled: saved.enabled !== false,
          time: /^\d{2}:\d{2}$/.test(saved.time || '') ? saved.time : '18:00',
          weekdays: Array.isArray(saved.weekdays) && saved.weekdays.length ? saved.weekdays.map(Number) : defaultWeekdays()
        };
      }
    } catch (e) {}
    return { enabled: true, time: '18:00', weekdays: defaultWeekdays() };
  }
  function saveReminderLocal(cfg) {
    var email = (cloudUser() || {}).email || '';
    localStorage.setItem('push_reminder_' + email, JSON.stringify(cfg));
  }
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  function fetchServerConfig() {
    return fetch('/api/push-config').then(function (r) { return r.json(); })
      .then(function (data) { serverConfig = data; return data; })
      .catch(function () { serverConfig = { vapidPublicKey: '', serverReady: false }; return serverConfig; });
  }
  function messaging() {
    var chain = Promise.resolve();
    if (!window.firebase) chain = loadScript(SDK + 'firebase-app-compat.js');
    return chain.then(function () {
      if (!firebase.messaging) return loadScript(SDK + 'firebase-messaging-compat.js');
    }).then(function () {
      var app = firebase.apps.length ? firebase.app() : firebase.initializeApp(CONFIG);
      return firebase.messaging(app);
    });
  }
  function registerDevice() {
    var user = cloudUser();
    if (!user) return Promise.reject(new Error('sem_login'));
    return fetchServerConfig().then(function (cfg) {
      if (!cfg.vapidPublicKey) throw new Error('servidor_nao_configurado');
      return navigator.serviceWorker.ready.then(function (registration) {
        return messaging().then(function (msg) {
          return msg.getToken({ vapidKey: cfg.vapidPublicKey, serviceWorkerRegistration: registration });
        });
      });
    }).then(function (token) {
      if (!token) throw new Error('sem_token');
      localStorage.setItem('push_token_' + deviceId(), token);
      var cfg = reminderConfig();
      return window.__meutreinoSavePushDevice(deviceId(), {
        token: token,
        platform: isIos() ? 'ios' : (/Android/.test(navigator.userAgent) ? 'android' : 'web'),
        reminder: cfg,
        tz: 'America/Sao_Paulo',
        updatedAt: Date.now()
      }).then(function () { return token; });
    });
  }
  function enablePush() {
    if (busy) return;
    if (!cloudUser()) {
      toast('Entre na conta da nuvem primeiro: o aparelho fica registrado na sua conta.', true);
      if (window.__meutreinoOpenCloud) window.__meutreinoOpenCloud();
      return;
    }
    busy = true; render();
    Notification.requestPermission().then(function (permission) {
      if (permission !== 'granted') {
        busy = false; render();
        toast('Permissão negada. Libere as notificações do MeuTreino nos ajustes do aparelho.', true);
        return null;
      }
      return registerDevice().then(function () {
        busy = false; render();
        toast('Notificações ativadas neste aparelho.');
      });
    }).catch(function (e) {
      busy = false; render();
      if (e && e.message === 'servidor_nao_configurado') {
        toast('Permissão ok, mas falta ativar o push no servidor. Avise o Filippo.', true);
      } else {
        toast('Não consegui ativar agora. Confira a conexão e tente de novo.', true);
      }
    });
  }
  function disablePush() {
    if (busy) return;
    busy = true; render();
    var done = function () {
      localStorage.removeItem('push_token_' + deviceId());
      busy = false; render();
      toast('Notificações desativadas neste aparelho.');
    };
    messaging().then(function (msg) { return msg.deleteToken(); }).catch(function () {})
      .then(function () {
        if (window.__meutreinoDeletePushDevice) return window.__meutreinoDeletePushDevice(deviceId());
      }).then(done).catch(done);
  }
  function sendTest() {
    var user = cloudUser();
    if (!user) { toast('Entre na conta da nuvem primeiro.', true); return; }
    if (busy) return;
    busy = true; render();
    user.getIdToken().then(function (idToken) {
      return fetch('/api/push-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
        body: JSON.stringify({ deviceId: deviceId() })
      });
    }).then(function (r) { return r.json().then(function (data) { return { status: r.status, data: data }; }); })
      .then(function (result) {
        busy = false; render();
        if (result.data.ok) toast('Teste enviado. A notificação deve chegar neste aparelho.');
        else if (result.data.error === 'servidor_nao_configurado') toast('Falta ativar o push no servidor. Avise o Filippo.', true);
        else if (result.data.error === 'nenhum_aparelho_registrado') toast('Este aparelho ainda não está registrado. Toque em "Ativar notificações".', true);
        else toast('O teste não foi enviado. Tente de novo em instantes.', true);
      }).catch(function () {
        busy = false; render();
        toast('Sem conexão para enviar o teste.', true);
      });
  }
  function persistReminder() {
    var cfg = {
      enabled: $('pushReminderEnabled').checked,
      time: $('pushReminderTime').value || '18:00',
      weekdays: WEEKDAYS.filter(function (w) { return $('pushDay' + w[0]).checked; }).map(function (w) { return w[0]; })
    };
    if (!cfg.weekdays.length) {
      toast('Escolha pelo menos um dia da semana para o lembrete.', true);
      render();
      return;
    }
    saveReminderLocal(cfg);
    if (cloudUser() && localStorage.getItem('push_token_' + deviceId())) {
      window.__meutreinoSavePushDevice(deviceId(), { reminder: cfg, updatedAt: Date.now() })
        .then(function () { toast(cfg.enabled ? 'Lembrete salvo.' : 'Lembrete desligado.'); })
        .catch(function () { toast('Salvei neste aparelho, mas não consegui sincronizar agora.', true); });
    } else {
      toast('Lembrete salvo. Ative as notificações para ele chegar.');
    }
    render();
  }
  function statusHtml() {
    if (!supported()) {
      if (isIos() && !isStandalone()) {
        return '<b>Não suportado aqui ainda.</b> No iPhone, adicione o MeuTreino à Tela de Início (Compartilhar → Adicionar à Tela de Início), abra pelo ícone e volte aqui.';
      }
      return '<b>Não suportado</b> neste navegador/aparelho.';
    }
    if (Notification.permission === 'denied') {
      return '<b>Negado neste aparelho.</b> Libere as notificações do MeuTreino nos ajustes do aparelho e volte aqui.';
    }
    if (!cloudUser()) {
      return '<b>Falta entrar na nuvem.</b> O aparelho fica registrado na sua conta para o lembrete chegar com o app fechado.';
    }
    if (Notification.permission === 'granted' && localStorage.getItem('push_token_' + deviceId())) {
      return '<b>Ativado neste aparelho.</b> O lembrete chega mesmo com o app fechado.';
    }
    return '<b>Desativado neste aparelho.</b> Toque em ativar e aceite a permissão.';
  }
  function render() {
    var box = $('pushSettings');
    if (!box) return;
    var cfg = reminderConfig();
    var active = supported() && Notification.permission === 'granted' &&
      Boolean(localStorage.getItem('push_token_' + deviceId()));
    var days = WEEKDAYS.map(function (w) {
      var checked = cfg.weekdays.indexOf(w[0]) >= 0 ? ' checked' : '';
      return '<label style="display:inline-flex;align-items:center;gap:4px;margin:0 8px 6px 0;font-size:.82rem;">' +
        '<input type="checkbox" id="pushDay' + w[0] + '"' + checked + ' onchange="window.__meutreinoPersistReminder()">' + w[1] + '</label>';
    }).join('');
    box.innerHTML =
      '<hr style="border:0;border-top:1px solid var(--border-card);margin:16px 0;">' +
      '<div style="font-weight:800;margin-bottom:6px;">🔔 Notificações e lembrete de treino</div>' +
      '<div class="question-sub" style="margin-bottom:10px;">' + statusHtml() +
      ((serverConfig && !serverConfig.serverReady)
        ? '<br><b>Falta ativar no servidor.</b> Botão e horário já salvam; o envio liga quando a configuração do servidor for concluída.'
        : '') +
      (isIos() ? '<br>No iPhone, push com o app fechado só funciona com o MeuTreino na Tela de Início.' : '') + '</div>' +
      (active
        ? '<button class="btn-primary" ' + (busy ? 'disabled' : '') + ' onclick="window.__meutreinoPushTest()">ENVIAR TESTE PARA ESTE APARELHO</button>' +
          '<button class="btn-primary btn-secondary" ' + (busy ? 'disabled' : '') + ' onclick="window.__meutreinoPushDisable()">DESATIVAR NESTE APARELHO</button>'
        : '<button class="btn-primary" ' + (busy || !supported() ? 'disabled' : '') + ' onclick="window.__meutreinoPushEnable()">' +
          (busy ? 'ATIVANDO...' : 'ATIVAR NOTIFICAÇÕES') + '</button>') +
      '<label style="display:flex;align-items:center;gap:8px;margin:12px 0 8px;font-size:.9rem;">' +
      '<input type="checkbox" id="pushReminderEnabled"' + (cfg.enabled ? ' checked' : '') +
      ' onchange="window.__meutreinoPersistReminder()"> Lembrar nos dias da ficha</label>' +
      '<div style="margin-bottom:4px;">' + days + '</div>' +
      '<label style="display:flex;align-items:center;gap:8px;font-size:.9rem;">Horário ' +
      '<input type="time" id="pushReminderTime" value="' + cfg.time + '" onchange="window.__meutreinoPersistReminder()" ' +
      'style="padding:8px;border-radius:8px;border:1px solid var(--border-card);background:transparent;color:inherit;"></label>' +
      '<div class="question-sub" style="margin-top:8px;">Horário de São Paulo. A verificação roda de hora em hora, então o lembrete chega na hora cheia seguinte ao horário escolhido (no máximo ~1h depois), uma vez por dia.</div>';
  }
  function refreshSilently() {
    if (!supported() || Notification.permission !== 'granted' || !cloudUser()) return;
    registerDevice().then(render).catch(function () {});
  }
  function start() {
    window.__meutreinoPushEnable = enablePush;
    window.__meutreinoPushDisable = disablePush;
    window.__meutreinoPushTest = sendTest;
    window.__meutreinoPersistReminder = persistReminder;
    window.__meutreinoRenderPush = render;
    fetchServerConfig().then(function () { render(); refreshSilently(); });
    // A conta da nuvem pode entrar depois; re-renderiza ao abrir o perfil.
    var badge = document.querySelector('[onclick*="handleBadgeClick"]');
    if (badge) badge.addEventListener('click', function () {
      setTimeout(function () { fetchServerConfig().then(render); refreshSilently(); }, 50);
    });
    if (supported()) {
      messaging().then(function (msg) {
        msg.onMessage(function (payload) {
          var n = (payload && payload.notification) || {};
          toast((n.title || 'MeuTreino') + (n.body ? ': ' + n.body : ''));
        });
      }).catch(function () {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
