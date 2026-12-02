(() => {
  const $ = id => document.getElementById(id);
  const fragment = new URLSearchParams(location.hash.slice(1));
  let token = fragment.get('type') === 'recovery' && !fragment.has('error') ? fragment.get('access_token') : null;
  // Recovery credentials are held only in memory and immediately removed from the address bar.
  history.replaceState(null, '', location.pathname);
  fragment.delete('access_token');
  fragment.delete('refresh_token');
  const validToken = value => typeof value === 'string' && /^[A-Za-z0-9._-]{20,4096}$/.test(value);
  if (!validToken(token)) {
    token = null;
    I18N.bind($('resetStatus'), 'authRecoveryInvalid');
    $('requestNewLink').hidden = false;
    return;
  }
  $('resetPasswordForm').hidden = false;
  $('newPassword').focus();
  $('resetPasswordForm').onsubmit = async event => {
    event.preventDefault();
    if ($('resetSubmit').disabled || !$('resetPasswordForm').reportValidity()) return;
    const password = $('newPassword').value;
    if (password !== $('newPasswordConfirm').value) {
      I18N.bind($('resetStatus'), 'authPasswordMismatch');
      $('newPasswordConfirm').focus();
      return;
    }
    $('resetSubmit').disabled = true;
    $('resetPasswordForm').setAttribute('aria-busy', 'true');
    I18N.bind($('resetStatus'), 'authWorking');
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken: token, password })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'authUnavailable');
      token = null;
      $('newPassword').value = ''; $('newPasswordConfirm').value = '';
      $('resetPasswordForm').hidden = true;
      $('resetStatus').classList.add('auth-success');
      I18N.bind($('resetStatus'), 'authPasswordUpdated');
      $('resetLoginLink').hidden = false; $('resetLoginLink').focus();
    } catch (error) {
      const known = ['authRecoveryInvalid', 'authPasswordRejected', 'authInvalidInput', 'authRateLimited', 'authNotConfigured'];
      I18N.bind($('resetStatus'), known.includes(error.message) ? error.message : 'authUnavailable');
      if (error.message === 'authRecoveryInvalid') { token = null; $('resetPasswordForm').hidden = true; $('requestNewLink').hidden = false; }
    } finally {
      $('resetSubmit').disabled = false;
      $('resetPasswordForm').removeAttribute('aria-busy');
    }
  };
})();
