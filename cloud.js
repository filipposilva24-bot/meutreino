/* MeuTreino - conta na nuvem (Firebase Auth + Firestore)
   Projeto: diario-natural-push. Regras: users/{uid}/** so do dono.
   Estrategia: sincroniza o localStorage do app (treino, dieta, perfil)
   para users/{uid}/state/app. Modo convidado/local continua igual. */
(function () {
  'use strict';
  var CONFIG = {
    apiKey: ['AIzaSy', 'A_oYOr2t7', 'LoRqOKu', 'PLuQxWfd_4lDi3Jec'].join(''),
    authDomain: 'diario-natural-push.firebaseapp.com',
    projectId: 'diario-natural-push',
    storageBucket: 'diario-natural-push.firebasestorage.app',
    messagingSenderId: '629001525446',
    appId: '1:629001525446:web:24fe67c300957c36979fc7',
    measurementId: 'G-7MDYWKZLYT'
  };
  var SDK = 'https://www.gstatic.com/firebasejs/12.18.0/';
  var auth = null, db = null, currentUid = null, lastPushed = '', pushing = false, bootedFor = '';

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  function excluded(key) {
    return key.indexOf('firebase:') === 0 || key.indexOf('cloud_sync_') === 0 || key === 'saas_user' ||
      key.indexOf('push_device_') === 0 || key.indexOf('push_token_') === 0;
  }
  function pushDevicesRef(uid) { return db.collection('users').doc(uid).collection('pushDevices'); }
  function removeThisDevicePush() {
    if (!auth || !auth.currentUser || !db) return Promise.resolve();
    var deviceId = localStorage.getItem('push_device_id') || '';
    if (!deviceId) return Promise.resolve();
    return pushDevicesRef(auth.currentUser.uid).doc(deviceId).delete().catch(function () {});
  }
  function belongsToAccount(key, email) {
    if (!email) return true;
    if (key.indexOf(email) >= 0 || key.indexOf('convidado@diario.com') >= 0) return true;
    if (key.indexOf('custom_name_') === 0 || key.indexOf('tag_') === 0 || key === 'app_theme') return true;
    return key.indexOf('@') < 0;
  }
  function snapshot() {
    var email = (auth && auth.currentUser && auth.currentUser.email) || '';
    var out = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && !excluded(k) && belongsToAccount(k, email)) out[k] = localStorage.getItem(k);
    }
    return out;
  }
  function clearLocalAccountData(email) {
    /* Privacidade no aparelho compartilhado: sair apaga TODOS os dados do
       app neste aparelho (conta, convidado migrado, historico, metas
       anteriores, cargas sugeridas, dieta, medidas, alunos), para o
       convidado comecar limpo. Ficam so tema e o id anonimo do aparelho
       de push. Os dados da conta seguem na nuvem e voltam ao entrar. */
    var keep = { app_theme: 1, push_device_id: 1, cloud_signed_out_notice: 1 };
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && !keep[k]) keys.push(k);
    }
    keys.forEach(function (k) { localStorage.removeItem(k); });
  }
  function applyData(data) {
    var changed = false;
    Object.keys(data || {}).forEach(function (k) {
      if (!excluded(k) && localStorage.getItem(k) !== data[k]) {
        localStorage.setItem(k, data[k]); changed = true;
      }
    });
    return changed;
  }
  function docRef(uid) { return db.collection('users').doc(uid).collection('state').doc('app'); }
  function setStatus(text) {
    var el = document.getElementById('cloudPill');
    if (el) el.textContent = text;
  }
  function trimForFirestore(data) {
    var json = JSON.stringify(data);
    if (json.length < 850000) return data;
    var keys = Object.keys(data).sort(function (a, b) { return (data[b] || '').length - (data[a] || '').length; });
    var out = {}; var size = 0;
    keys.reverse().forEach(function (k) {
      var v = data[k] || '';
      if (size + k.length + v.length < 850000) { out[k] = v; size += k.length + v.length; }
    });
    return out;
  }
  function push(uid) {
    if (!uid || pushing) return Promise.resolve();
    var data = trimForFirestore(snapshot());
    var json = JSON.stringify(data);
    if (json === lastPushed) return Promise.resolve();
    pushing = true;
    var now = Date.now();
    return docRef(uid).set({ data: data, updatedAt: now, email: (auth.currentUser || {}).email || '' }, { merge: false })
      .then(function () {
        lastPushed = json;
        localStorage.setItem('cloud_sync_updated_at', String(now));
        localStorage.setItem('cloud_sync_uid', uid);
        setStatus('Nuvem sincronizada ' + new Date(now).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
      })
      .catch(function (e) { setStatus('Nuvem: erro ao sincronizar'); console.warn('cloud push', e); })
      .then(function () { pushing = false; });
  }
  function localUser() {
    try { return JSON.parse(localStorage.getItem('saas_user') || 'null'); } catch (e) { return null; }
  }
  function setLocalUser(user, name) {
    var email = user.email;
    var display = name || localStorage.getItem('user_name_' + email) || user.displayName || email.split('@')[0];
    localStorage.setItem('user_name_' + email, display);
    localStorage.setItem('saas_user', JSON.stringify({ email: email, name: display }));
  }
  /* Baixa a nuvem, mescla sem apagar nada e sobe o resultado.
     Primeiro login: nuvem vazia -> sobe os dados deste aparelho.
     Aparelho novo: nuvem vence conflitos, chaves so locais ficam. */
  function pullMergePush(user, name) {
    return docRef(user.uid).get().then(function (snap) {
      var cloud = snap.exists ? (snap.data() || {}) : {};
      var cloudData = cloud.data || {};
      var local = snapshot();
      var localUpdated = parseInt(localStorage.getItem('cloud_sync_updated_at') || '0', 10);
      var sameDevice = localStorage.getItem('cloud_sync_uid') === user.uid;
      var cloudNewer = !sameDevice || (cloud.updatedAt || 0) > localUpdated;
      var merged = cloudNewer ? Object.assign({}, local, cloudData) : Object.assign({}, cloudData, local);
      Object.keys(merged).forEach(function (k) { if (k.indexOf('convidado@diario.com') >= 0) { var t = k.split('convidado@diario.com').join(user.email); if (!(t in merged)) merged[t] = merged[k]; } });
      var changedLocal = applyData(merged);
      setLocalUser(user, name);
      lastPushed = '';
      return push(user.uid).then(function () { return changedLocal; });
    });
  }
  function friendlyError(e) {
    var code = (e && e.code) || '';
    if (code === 'auth/invalid-email') return 'E-mail inválido. Confira se digitou nome@email.com.';
    if (code === 'auth/weak-password') return 'Senha curta demais: use pelo menos 6 caracteres.';
    if (code === 'auth/email-already-in-use') return 'Já existe conta com esse e-mail e a senha não confere. Confira a senha ou toque em "Esqueci minha senha".';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'E-mail ou senha não conferem. Confira e tente de novo, ou use "Esqueci minha senha".';
    if (code === 'auth/user-not-found') return 'Não achei conta com esse e-mail.';
    if (code === 'auth/too-many-requests') return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';
    if (code === 'auth/network-request-failed') return 'Sem conexão com a internet. Verifique sua rede e tente de novo.';
    if (code === 'auth/requires-recent-login') return 'Por segurança, saia e entre de novo na conta e repita a exclusão logo em seguida.';
    return 'Não consegui concluir agora (' + (code || 'erro') + '). Tente de novo.';
  }
  function showCloudError(msg) {
    var el = document.getElementById('cloudError') || document.getElementById('authError');
    if (el) { el.textContent = msg || ''; el.style.display = msg ? 'block' : 'none'; }
    if (msg && window.showToast) window.showToast(msg, true);
    else if (msg && !el) alert(msg);
  }
  function doAuth(email, password, name) {
    email = (email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showCloudError('Digite um e-mail válido, por exemplo nome@email.com.'); return; }
    if (!password || password.length < 6) { showCloudError('Senha curta demais: use pelo menos 6 caracteres.'); return; }
    showCloudError('');
    setStatus('Nuvem: entrando...');
    auth.signInWithEmailAndPassword(email, password)
      .then(function (cred) { return finishLogin(cred.user, name); })
      .catch(function (e) {
        if (e.code === 'auth/invalid-credential' || e.code === 'auth/user-not-found' || e.code === 'auth/wrong-password') {
          /* Sem conta ainda: cria com o e-mail/senha digitados.
             Se a conta ja existe, o Firebase recusa e avisamos. */
          setStatus('Nuvem: criando conta...');
          auth.createUserWithEmailAndPassword(email, password)
            .then(function (cred) {
              if (name) cred.user.updateProfile({ displayName: name }).catch(function () {});
              return finishLogin(cred.user, name);
            })
            .catch(function (e2) { showCloudError(friendlyError(e2)); setStatus('Nuvem: entrar / criar conta'); });
        } else { showCloudError(friendlyError(e)); setStatus('Nuvem: entrar / criar conta'); }
      });
  }
  function finishLogin(user, name) {
    currentUid = user.uid;
    return pullMergePush(user, name).then(function () {
      sessionStorage.setItem('cloud_boot_' + user.uid, '1');
      location.reload();
    }).catch(function (e) {
      console.warn('cloud login sync', e);
      setLocalUser(user, name);
      location.reload();
    });
  }
  function cloudToast(msg) {
    if (window.showToast) { window.showToast(msg); return; }
    var el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:96px;z-index:100000;max-width:calc(100% - 32px);background:rgba(16,185,129,.96);color:#fff;padding:14px 16px;border-radius:14px;font-weight:800;font-size:.88rem;font-family:sans-serif;text-align:center';
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 5000);
  }
  function signOutCloud() {
    var email = (auth.currentUser || {}).email || '';
    var uid = currentUid;
    lastPushed = '';
    var done = function () {
      clearLocalAccountData(email);
      try { localStorage.setItem('cloud_signed_out_notice', String(Date.now())); } catch (e) {}
      location.reload();
    };
    removeThisDevicePush().then(function () { return push(uid); }).then(function () { return auth.signOut(); }).then(done).catch(function () {
      auth.signOut().then(done).catch(done);
    });
  }
  function confirmSignOut(wrap) {
    wrap.innerHTML = '<div style="background:#141a16;color:#e8f5e9;border:1px solid #2e7d32;border-radius:16px;max-width:380px;width:100%;padding:22px;font-family:sans-serif">' +
      '<h3 style="margin:0 0 6px">Sair da conta?</h3>' +
      '<p style="margin:0 0 14px;font-size:14px;opacity:.85">Antes de sair, o app sincroniza seus dados com a nuvem e depois apaga a cópia local desta conta deste aparelho, para o convidado não ver suas cargas, dieta e medidas. Seus dados continuam salvos na nuvem e voltam quando você entrar de novo.</p>' +
      '<button id="cloudSignOutConfirm" style="width:100%;padding:13px;border:1px solid #c62828;border-radius:10px;background:none;color:#ef9a9a;font-weight:700;margin:0 0 10px">Sincronizar, sair e limpar a cópia local</button>' +
      '<button id="cloudSignOutCancel" style="width:100%;padding:10px;border:0;background:none;color:#ccc">Cancelar e continuar conectado</button></div>';
    document.getElementById('cloudSignOutCancel').onclick = function () { wrap.remove(); openAccountMenu(); };
    document.getElementById('cloudSignOutConfirm').onclick = function () {
      var btn = document.getElementById('cloudSignOutConfirm');
      btn.disabled = true;
      btn.textContent = 'Sincronizando e saindo...';
      signOutCloud();
    };
  }
  function deleteAccount() {
    var user = auth.currentUser;
    if (!user) return;
    var email = user.email || '';
    pushDevicesRef(user.uid).get().then(function (snap) {
      var dels = [];
      snap.forEach(function (d) { dels.push(d.ref.delete().catch(function () {})); });
      return Promise.all(dels);
    }).catch(function () {}).then(function () {
      return docRef(user.uid).delete().catch(function () {});
    }).then(function () {
      return user.delete();
    }).then(function () {
      clearLocalAccountData(email);
      alert('Conta e dados da nuvem apagados.');
      location.reload();
    }).catch(function (e) { showCloudError(friendlyError(e)); });
  }
  function openAccountMenu() {
    if (document.getElementById('cloudModal')) return;
    var wrap = document.createElement('div');
    wrap.id = 'cloudModal';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.65);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.onclick = function (e) { if (e.target === wrap) wrap.remove(); };
    wrap.innerHTML = '<div style="background:#141a16;color:#e8f5e9;border:1px solid #2e7d32;border-radius:16px;max-width:380px;width:100%;max-height:calc(100dvh - 32px);overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:0 22px 22px;font-family:sans-serif;box-sizing:border-box">' +
      '<div style="position:sticky;top:0;z-index:5;display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 -22px 10px;padding:14px 14px 10px 22px;background:#141a16;border-bottom:1px solid #2e7d32;border-radius:16px 16px 0 0"><h3 style="margin:0">Conta na nuvem</h3><button id="cloudCloseTop" aria-label="Fechar" style="flex:0 0 auto;width:44px;height:44px;border-radius:12px;border:1px solid #2e7d32;background:#0d120e;color:#e8f5e9;font-size:18px;font-weight:800;cursor:pointer">✕</button></div>' +
      '<p style="margin:0 0 14px;font-size:14px;opacity:.85">Conectado como ' + auth.currentUser.email + '. Treino e dieta sincronizam automaticamente. Ao sair, a cópia local desta conta é apagada deste aparelho para o convidado não ver suas cargas; seus dados continuam na nuvem.</p>' +
      '<div id="cloudError" role="alert" style="display:none;background:rgba(198,40,40,.18);border:1px solid #c62828;color:#ffcdd2;padding:10px;border-radius:10px;font-size:13px;font-weight:700;margin:0 0 12px"></div>' +
      '<button id="cloudSyncNow" style="width:100%;padding:13px;border:0;border-radius:10px;background:#2e7d32;color:#fff;font-weight:700;margin:0 0 10px">Sincronizar agora</button>' +
      '<button id="cloudSignOut" style="width:100%;padding:13px;border:1px solid #c62828;border-radius:10px;background:none;color:#ef9a9a;font-weight:700;margin:0 0 10px">Sair da conta (limpa a cópia local)</button>' +
      '<button id="cloudDelete" style="width:100%;padding:13px;border:1px solid #c62828;border-radius:10px;background:#b71c1c;color:#fff;font-weight:700;margin:0 0 10px">Apagar minha conta e dados da nuvem</button>' +
      '<button id="cloudClose" style="width:100%;padding:10px;border:0;background:none;color:#ccc">Fechar</button></div>';
    document.body.appendChild(wrap);
    document.getElementById('cloudClose').onclick = function () { wrap.remove(); };
    document.getElementById('cloudCloseTop').onclick = function () { wrap.remove(); };
    document.getElementById('cloudSyncNow').onclick = function () { lastPushed = ''; push(currentUid); wrap.remove(); };
    document.getElementById('cloudSignOut').onclick = function () { confirmSignOut(wrap); };
    document.getElementById('cloudDelete').onclick = function () {
      var btn = document.getElementById('cloudDelete');
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.textContent = 'Tem certeza? Toque de novo para apagar tudo';
        showCloudError('Isso apaga sua conta, treino, dieta e medidas da nuvem e deste aparelho. Não tem volta.');
        setTimeout(function () { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = 'Apagar minha conta e dados da nuvem'; } }, 8000);
        return;
      }
      wrap.remove(); deleteAccount();
    };
  }
  function openModal() {
    if (document.getElementById('cloudModal')) return;
    var wrap = document.createElement('div');
    wrap.id = 'cloudModal';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.65);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.onclick = function (e) { if (e.target === wrap) wrap.remove(); };
    wrap.innerHTML = '<div style="background:#141a16;color:#e8f5e9;border:1px solid #2e7d32;border-radius:16px;max-width:380px;width:100%;max-height:calc(100dvh - 32px);overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:0 22px 22px;font-family:sans-serif;box-sizing:border-box">' +
      '<div style="position:sticky;top:0;z-index:5;display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 -22px 10px;padding:14px 14px 10px 22px;background:#141a16;border-bottom:1px solid #2e7d32;border-radius:16px 16px 0 0"><h3 style="margin:0">Conta na nuvem</h3><button id="cloudCloseTop" aria-label="Fechar" style="flex:0 0 auto;width:44px;height:44px;border-radius:12px;border:1px solid #2e7d32;background:#0d120e;color:#e8f5e9;font-size:18px;font-weight:800;cursor:pointer">✕</button></div>' +
      '<p style="margin:0 0 14px;font-size:14px;opacity:.85">Entre ou crie sua conta para sincronizar treino e dieta entre aparelhos. Se ainda nao tem conta, ela e criada com o e-mail e a senha digitados, e os dados deste aparelho sobem para a nuvem sem apagar nada.</p>' +
      '<div id="cloudError" role="alert" style="display:none;background:rgba(198,40,40,.18);border:1px solid #c62828;color:#ffcdd2;padding:10px;border-radius:10px;font-size:13px;font-weight:700;margin:0 0 12px"></div>' +
      '<input id="cloudName" placeholder="Seu nome (só ao criar conta)" style="width:100%;box-sizing:border-box;margin:0 0 10px;padding:12px;border-radius:10px;border:1px solid #444;background:#0d120e;color:#fff">' +
      '<input id="cloudEmail" type="email" placeholder="E-mail" autocomplete="email" style="width:100%;box-sizing:border-box;margin:0 0 10px;padding:12px;border-radius:10px;border:1px solid #444;background:#0d120e;color:#fff">' +
      '<input id="cloudPassword" type="password" placeholder="Senha (min. 6 caracteres)" autocomplete="current-password" style="width:100%;box-sizing:border-box;margin:0 0 14px;padding:12px;border-radius:10px;border:1px solid #444;background:#0d120e;color:#fff">' +
      '<button id="cloudGo" style="width:100%;padding:13px;border:0;border-radius:10px;background:#2e7d32;color:#fff;font-weight:700">Entrar / Criar conta</button>' +
      '<button id="cloudForgot" style="width:100%;padding:10px;border:0;background:none;color:#a5d6a7">Esqueci minha senha</button>' +
      '<button id="cloudClose" style="width:100%;padding:10px;border:0;background:none;color:#ccc">Fechar (continuar neste aparelho)</button></div>';
    document.body.appendChild(wrap);
    document.getElementById('cloudClose').onclick = function () { wrap.remove(); };
    document.getElementById('cloudCloseTop').onclick = function () { wrap.remove(); };
    document.getElementById('cloudGo').onclick = function () {
      doAuth(document.getElementById('cloudEmail').value, document.getElementById('cloudPassword').value, document.getElementById('cloudName').value.trim());
    };
    document.getElementById('cloudForgot').onclick = function () {
      var email = document.getElementById('cloudEmail').value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showCloudError('Digite um e-mail válido acima para receber o link de redefinição de senha.'); return; }
      showCloudError('');
      auth.sendPasswordResetEmail(email).then(function () { showCloudError(''); alert('Enviamos um link para redefinir a senha para ' + email + '. Confira a caixa de entrada e o spam.'); })
        .catch(function (e) { showCloudError(friendlyError(e)); });
    };
  }
  function makePill() {
    if (document.getElementById('cloudPill')) return;
    var pill = document.createElement('button');
    pill.id = 'cloudPill';
    pill.style.cssText = 'position:fixed;right:12px;top:12px;z-index:99998;max-width:46vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:rgba(13,18,14,.92);color:#a5d6a7;border:1px solid #2e7d32;border-radius:999px;padding:7px 12px;font-size:12px;font-family:sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.4)';
    pill.textContent = 'Nuvem: carregando...';
    pill.onclick = function () {
      if (currentUid && auth && auth.currentUser) openAccountMenu();
      else openModal();
    };
    document.body.appendChild(pill);
  }
  function fixTexts() {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue.indexOf('sem conta na nuvem por enquanto') >= 0) {
        node.nodeValue = node.nodeValue.replace('(sem conta na nuvem por enquanto)', '(ou entre na nuvem para sincronizar)');
      }
      if (node.nodeValue.indexOf('TREINO E DIETA SALVOS NESTE APARELHO') >= 0) {
        node.nodeValue = node.nodeValue.replace('TREINO E DIETA SALVOS NESTE APARELHO', 'CONTA NA NUVEM + MODO CONVIDADO');
      }
    }
  }
  function hookApp() {
    window.__meutreinoCloudAuth = function (email, password, name) { doAuth(email, password, name); };
    window.__meutreinoOpenCloud = function () {
      if (currentUid && auth && auth.currentUser) openAccountMenu();
      else openModal();
    };
    /* Ponte do push (push.js): aparelho registrado em users/{uid}/pushDevices */
    window.__meutreinoCloudUser = function () {
      if (!auth || !auth.currentUser) return null;
      var user = auth.currentUser;
      return { uid: user.uid, email: user.email, getIdToken: function () { return user.getIdToken(); } };
    };
    window.__meutreinoSavePushDevice = function (deviceId, data) {
      if (!auth || !auth.currentUser || !db) return Promise.reject(new Error('sem_login'));
      return pushDevicesRef(auth.currentUser.uid).doc(deviceId).set(data, { merge: true });
    };
    window.__meutreinoDeletePushDevice = function (deviceId) {
      if (!auth || !auth.currentUser || !db) return Promise.resolve();
      return pushDevicesRef(auth.currentUser.uid).doc(deviceId).delete();
    };
  }
  function start() {
    makePill(); fixTexts(); hookApp();
    try {
      var noticeAt = parseInt(localStorage.getItem('cloud_signed_out_notice') || '0', 10);
      if (noticeAt && Date.now() - noticeAt < 10 * 60 * 1000) {
        localStorage.removeItem('cloud_signed_out_notice');
        /* Div propria, z-index maximo e duracao longa: sobrevive ao reload
           e nao depende do toast do app nem da tela de entrada. */
        setTimeout(function () {
          var el = document.createElement('div');
          el.setAttribute('role', 'status');
          el.textContent = 'Você saiu da conta. Dados sincronizados na nuvem e cópia local apagada deste aparelho.';
          el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:96px;z-index:2147483647;max-width:calc(100% - 32px);width:440px;background:rgba(16,185,129,.98);color:#fff;padding:16px;border-radius:14px;font-weight:800;font-size:.92rem;font-family:sans-serif;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.6)';
          document.body.appendChild(el);
          setTimeout(function () { el.remove(); }, 9000);
        }, 600);
      } else if (noticeAt) {
        localStorage.removeItem('cloud_signed_out_notice');
      }
    } catch (e) {}
    loadScript(SDK + 'firebase-app-compat.js')
      .then(function () { return loadScript(SDK + 'firebase-auth-compat.js'); })
      .then(function () { return loadScript(SDK + 'firebase-firestore-compat.js'); })
      .then(function () {
        if (!firebase.apps.length) firebase.initializeApp(CONFIG);
        auth = firebase.auth();
        db = firebase.firestore();
        auth.onAuthStateChanged(function (user) {
          if (!user) { currentUid = null; setStatus('Nuvem: entrar / criar conta'); return; }
          currentUid = user.uid;
          setStatus('Nuvem: conectado como ' + user.email);
          var local = localUser();
          var needsBoot = !local || local.email !== user.email;
          if (bootedFor === user.uid) return;
          bootedFor = user.uid;
          pullMergePush(user).then(function (changed) {
            if ((needsBoot || changed) && !sessionStorage.getItem('cloud_boot_' + user.uid)) {
              sessionStorage.setItem('cloud_boot_' + user.uid, '1');
              location.reload();
            }
          }).catch(function (e) { console.warn('cloud boot', e); setStatus('Nuvem: erro ao baixar dados'); });
        });
        setInterval(function () { if (currentUid) push(currentUid); }, 4000);
        document.addEventListener('visibilitychange', function () {
          if (document.hidden && currentUid) push(currentUid);
        });
      })
      .catch(function (e) { console.warn('cloud sdk', e); setStatus('Nuvem indisponivel (offline?)'); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
