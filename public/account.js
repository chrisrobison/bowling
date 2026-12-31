// The dialog for forgotten passwords and account settings.
(() => {
  const $ = (id) => document.getElementById(id);
  const dialog = $('dialog');
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const say = (text) => { const m = dialog.querySelector('.msg'); if (m) m.textContent = text; };

  function show(title, ...content) {
    dialog.replaceChildren(
      el('button', { type: 'button', className: 'btn close', textContent: '✕', title: 'Close', onclick: () => dialog.close() }),
      el('h2', { id: 'dialogtitle', textContent: title }),
      el('p', { className: 'msg', role: 'status' }),
      ...content);
    if (!dialog.open) dialog.showModal();
  }

  // fields are [name, label, input properties]; run gets the typed values
  function form(fields, label, run) {
    const inputs = fields.map(([name, text, props]) => [name, el('input', { name, maxLength: 254, required: true, ...props }), text]);
    const submit = el('button', { className: 'btn', textContent: label });
    const node = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        say(''); submit.disabled = true;
        try {
          await run(Object.fromEntries(inputs.map(([name, input]) => [name, input.value])), node);
        } catch (err) { say(err.message); }
        submit.disabled = false;
      },
    }, ...inputs.map(([, input, text]) => el('label', {}, text, input)), submit);
    return node;
  }

  const current = { type: 'password', autocomplete: 'current-password' };
  const fresh = { type: 'password', autocomplete: 'new-password', minLength: 8, maxLength: 200 };
  const matching = (body) => { if (body.newPassword !== body.again) throw new Error("The new passwords don't match"); };

  function forgot() {
    show('Forgot my password',
      el('p', { textContent: 'We will email a reset link to the address on your account.' }),
      form([['login', 'Username or email', { value: $('username').value, autocomplete: 'username' }]], 'Send the link', async (body, node) => {
        await api('POST', '/api/forgot', body);
        node.remove();
        say('If that account has an email address, a link is on its way. It works for 60 minutes. Check your spam folder too.');
      }));
  }

  function reset(token) {
    show('Choose a new password',
      form([['newPassword', 'New password (8+ characters)', fresh], ['again', 'New password again', fresh]], 'Change password', async (body, node) => {
        matching(body);
        const { user } = await api('POST', '/api/reset', { token, password: body.newPassword });
        node.remove();
        say(`Password changed. You are signed in as ${user}.`);
        dialog.append(el('button', { type: 'button', className: 'btn', textContent: 'Continue', onclick: () => location.reload() }));
        // the page behind may still show another account
        dialog.addEventListener('close', () => location.reload(), { once: true });
      }));
  }

  async function open(done) {
    let me;
    try { me = await api('GET', '/api/account'); }
    catch (e) { return show('Account', el('p', { textContent: e.message })); }
    const save = (path, message) => async (body) => { await api('POST', path, body); await open(message); };
    const heading = (text) => el('h3', { textContent: text });
    show('Account',
      el('p', { textContent: `Signed in as ${me.username}` }),
      ...(me.email ? [] : [el('p', { textContent: 'Add an email address so you can reset your password if you forget it.' })]),
      heading('Username'),
      form([['username', 'Username', { value: me.username, autocomplete: 'username', maxLength: 24 }], ['password', 'Current password', current]],
        'Change username', save('/api/account/username', 'Username changed.')),
      heading('Email'),
      form([['email', 'Email (leave empty to remove)', { type: 'email', value: me.email, required: false, autocomplete: 'email' }], ['password', 'Current password', current]],
        'Save email', save('/api/account/email', 'Email saved.')),
      heading('Password'),
      form([['password', 'Current password', current], ['newPassword', 'New password (8+ characters)', fresh], ['again', 'New password again', fresh]],
        'Change password', async (body) => {
          matching(body);
          await save('/api/account/password', 'Password changed. Other devices were signed out.')(body);
        }),
      heading('Sessions'),
      el('button', {
        type: 'button', className: 'btn', textContent: 'Sign out my other devices',
        onclick: () => api('POST', '/api/account/signout-others', {}).then(() => say('Other devices were signed out.'), e => say(e.message)),
      }));
    if (done) { say(done); dialog.scrollTop = 0; }
  }

  $('forgot').addEventListener('click', forgot);

  // a link from a reset email ends in #reset=<token>; take it out of the address bar at once
  function fromLink() {
    const token = /^#reset=([a-f0-9]{64})$/.exec(location.hash)?.[1];
    if (!token) return;
    history.replaceState(null, '', location.pathname + location.search);
    reset(token);
  }
  window.addEventListener('hashchange', fromLink);
  fromLink();

  window.Account = { open: () => open() };
})();
