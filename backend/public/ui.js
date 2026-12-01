const form = document.querySelector('#account-form');
const loginTab = document.querySelector('#login-tab');
const signupTab = document.querySelector('#signup-tab');
const title = document.querySelector('#title');
const submit = document.querySelector('#submit');
const nicknameField = document.querySelector('#nickname-field');
const social = document.querySelector('#social');
const logout = document.querySelector('#logout');
const message = document.querySelector('#message');
const password = form.elements.namedItem('password');
const nickname = form.elements.namedItem('nickname');
let mode = 'login';

function showMessage(text = '', isError = false) {
  message.textContent = text;
  message.dataset.error = String(isError);
}

function showMode(next) {
  mode = next;
  const signup = mode === 'signup';
  title.textContent = submit.textContent = signup ? '회원가입' : '로그인';
  loginTab.setAttribute('aria-pressed', String(!signup));
  signupTab.setAttribute('aria-pressed', String(signup));
  nicknameField.hidden = nickname.disabled = !signup;
  nickname.required = signup;
  password.autocomplete = signup ? 'new-password' : 'current-password';
  password.minLength = signup ? 8 : 1;
  password.value = '';
  social.hidden = signup;
  showMessage();
}

function showAccount(user) {
  title.textContent = user ? user.nickname + '님, 반가워요' : '로그인';
  loginTab.parentElement.hidden = form.hidden = social.hidden = Boolean(user);
  logout.hidden = !user;
  if (!user) showMode('login');
}

async function request(path, data) {
  const response = await fetch(path, data === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || '요청을 처리하지 못했어요.');
  return result;
}

loginTab.addEventListener('click', () => showMode('login'));
signupTab.addEventListener('click', () => showMode('signup'));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const operation = mode;
  const data = Object.fromEntries(new FormData(form));
  submit.disabled = loginTab.disabled = signupTab.disabled = true;
  try {
    const user = await request('/api/auth/' + operation, data);
    form.reset();
    if (operation === 'signup') {
      showMode('login');
      form.elements.namedItem('loginId').value = user.loginId;
      password.focus();
      showMessage('회원가입이 완료됐어요. 비밀번호를 입력해 로그인해 주세요.');
    } else {
      const next = new URLSearchParams(location.search).get('next');
      const chatPath = next && /^\/chat\.html(?:\?id=[1-9]\d{0,19})?$/.test(next);
      location.assign(next?.startsWith('/?') || chatPath ? next : '/');
    }
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    submit.disabled = loginTab.disabled = signupTab.disabled = false;
  }
});

logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    await request('/api/auth/logout', {});
    showAccount(null);
    showMessage('로그아웃했어요.');
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    logout.disabled = false;
  }
});

function updateProviders(active) {
  let unavailable = false;
  for (const link of social.querySelectorAll('a')) {
    if (!active.includes(link.dataset.provider)) {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
      unavailable = true;
    }
  }
  document.querySelector('#provider-note').hidden = !unavailable;
}

request('/api/auth/providers').then(updateProviders).catch(() => updateProviders([]));
request('/api/me').then(showAccount).catch(() => {});

const result = new URLSearchParams(location.search).get('auth');
if (result === 'failed' || result === 'unavailable') {
  showMessage(result === 'failed'
    ? '소셜 로그인에 실패했어요. 다시 시도해 주세요.'
    : '아직 설정되지 않은 로그인 방식이에요.', true);
  history.replaceState(null, '', location.pathname);
}
