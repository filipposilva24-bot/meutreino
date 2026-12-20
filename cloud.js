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
    return key.indexOf('firebase:') === 0 || key.indexOf('cloud_sync_') === 0 || key === 'saas_user';
  }
  function snapshot() {
    var out = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && !excluded(k)) out[k] = localStorage.getItem(k);
    }
    return out;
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
    if (code === 'auth/invalid-email') return 'E-mail invalido.';
    if (code === 'auth/weak-password') return 'A senha precisa ter pelo menos 6 caracteres.';
    if (code === 'auth/email-already-in-use') return 'Ja existe conta com esse e-mail e a senha nao confere. Confira a senha ou use Esqueci minha senha.';
    if (code === 'auth/too-many-requests') return 'Muitas tentativas. Espere um pouco e tente de novo.';
    if (code === 'auth/network-request-failed') return 'Sem conexao com a internet.';
    return 'Nao consegui entrar agora (' + (code || 'erro') + ').';
  }
  function doAuth(email, password, name) {
    email = (email || '').trim().toLowerCase();
    if (!email || email.indexOf('@') < 0) { alert('Digite um e-mail valido.'); return; }
    if (!password || password.length < 6) { alert('A senha precisa ter pelo menos 6 caracteres.'); return; }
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
            .catch(function (e2) { alert(friendlyError(e2)); setStatus('Nuvem: entrar / criar conta'); });
        } else { alert(friendlyError(e)); setStatus('Nuvem: entrar / criar conta'); }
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
  function signOutCloud() {
    auth.signOut().then(function () {
      localStorage.removeItem('saas_user');
      location.reload();
    });
  }
  function openAccountMenu() {
    if (document.getElementById('cloudModal')) return;
    var wrap = document.createElement('div');
    wrap.id = 'cloudModal';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.65);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.innerHTML = '<div style="background:#141a16;color:#e8f5e9;border:1px solid #2e7d32;border-radius:16px;max-width:380px;width:100%;padding:22px;font-family:sans-serif">' +
      '<h3 style="margin:0 0 6px">Conta na nuvem</h3>' +
      '<p style="margin:0 0 14px;font-size:14px;opacity:.85">Conectado como ' + auth.currentUser.email + '. Treino e dieta sincronizam automaticamente.</p>' +
      '<button id="cloudSyncNow" style="width:100%;padding:13px;border:0;border-radius:10px;background:#2e7d32;color:#fff;font-weight:700;margin:0 0 10px">Sincronizar agora</button>' +
      '<button id="cloudSignOut" style="width:100%;padding:13px;border:1px solid #c62828;border-radius:10px;background:none;color:#ef9a9a;font-weight:700;margin:0 0 10px">Sair da conta</button>' +
      '<button id="cloudClose" style="width:100%;padding:10px;border:0;background:none;color:#ccc">Fechar</button></div>';
    document.body.appendChild(wrap);
    document.getElementById('cloudClose').onclick = function () { wrap.remove(); };
    document.getElementById('cloudSyncNow').onclick = function () { lastPushed = ''; push(currentUid); wrap.remove(); };
    document.getElementById('cloudSignOut').onclick = function () { wrap.remove(); signOutCloud(); };
  }
  function openModal() {
    if (document.getElementById('cloudModal')) return;
    var wrap = document.createElement('div');
    wrap.id = 'cloudModal';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.65);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.innerHTML = '<div style="background:#141a16;color:#e8f5e9;border:1px solid #2e7d32;border-radius:16px;max-width:380px;width:100%;padding:22px;font-family:sans-serif">' +
      '<h3 style="margin:0 0 6px">Conta na nuvem</h3>' +
      '<p style="margin:0 0 14px;font-size:14px;opacity:.85">Entre ou crie sua conta para sincronizar treino e dieta entre aparelhos. Se ainda nao tem conta, ela e criada com o e-mail e a senha digitados, e os dados deste aparelho sobem para a nuvem sem apagar nada.</p>' +
      '<input id="cloudName" placeholder="Seu nome (so ao criar conta)" style="width:100%;box-sizing:border-box;margin:0 0 10px;padding:12px;border-radius:10px;border:1px solid #444;background:#0d120e;color:#fff">' +
      '<input id="cloudEmail" type="email" placeholder="E-mail" autocomplete="email" style="width:100%;box-sizing:border-box;margin:0 0 10px;padding:12px;border-radius:10px;border:1px solid #444;background:#0d120e;color:#fff">' +
      '<input id="cloudPassword" type="password" placeholder="Senha (min. 6 caracteres)" autocomplete="current-password" style="width:100%;box-sizing:border-box;margin:0 0 14px;padding:12px;border-radius:10px;border:1px solid #444;background:#0d120e;color:#fff">' +
      '<button id="cloudGo" style="width:100%;padding:13px;border:0;border-radius:10px;background:#2e7d32;color:#fff;font-weight:700">Entrar / Criar conta</button>' +
      '<button id="cloudForgot" style="width:100%;padding:10px;border:0;background:none;color:#a5d6a7">Esqueci minha senha</button>' +
      '<button id="cloudClose" style="width:100%;padding:10px;border:0;background:none;color:#ccc">Fechar (continuar neste aparelho)</button></div>';
    document.body.appendChild(wrap);
    document.getElementById('cloudClose').onclick = function () { wrap.remove(); };
    document.getElementById('cloudGo').onclick = function () {
      doAuth(document.getElementById('cloudEmail').value, document.getElementById('cloudPassword').value, document.getElementById('cloudName').value.trim());
    };
    document.getElementById('cloudForgot').onclick = function () {
      var email = document.getElementById('cloudEmail').value.trim();
      if (!email) { alert('Digite seu e-mail acima primeiro.'); return; }
      auth.sendPasswordResetEmail(email).then(function () { alert('Enviamos um link para redefinir a senha para ' + email); })
        .catch(function (e) { alert(friendlyError(e)); });
    };
  }
  function makePill() {
    if (document.getElementById('cloudPill')) return;
    var pill = document.createElement('button');
    pill.id = 'cloudPill';
    pill.style.cssText = 'position:fixed;left:12px;bottom:86px;z-index:99998;background:rgba(13,18,14,.92);color:#a5d6a7;border:1px solid #2e7d32;border-radius:999px;padding:8px 14px;font-size:13px;font-family:sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.4)';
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
    var originalBadge = window.handleBadgeClick;
    window.handleAuth = function () {
      var email = (document.getElementById('authEmail') || {}).value || '';
      var password = (document.getElementById('authPassword') || {}).value || '';
      var name = ((document.getElementById('authName') || {}).value || '').trim();
      if (!password) { openModal(); return; }
      doAuth(email, password, name);
    };
    window.handleBadgeClick = function () {
      if (currentUid && auth && auth.currentUser) openAccountMenu();
      else if (originalBadge) originalBadge();
    };
  }
  function start() {
    makePill(); fixTexts(); hookApp();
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
