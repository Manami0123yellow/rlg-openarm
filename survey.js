const storageKey = 'packing-timing-study.v1';
const preview = new URLSearchParams(location.search).get('preview') === '1';
const apiOrigin = document.querySelector('meta[name="survey-api-origin"]')?.content || location.origin;
const inviteRequired = apiOrigin !== location.origin;
const inviteKey = new URLSearchParams(location.hash.slice(1)).get('invite');
const hasInvite = /^[0-9a-f]{64}$/.test(inviteKey ?? '');
const get = id => document.getElementById(id);
const sides = ['A', 'B'];
const videos = { A: get('video-a'), B: get('video-b') };
const firstFrames = { A: new Image(), B: new Image() };
const firstFrame = get('first-frame');
const playButtons = { A: get('play-a'), B: get('play-b') };
const pages = ['intro', 'survey', 'transition', 'review', 'done'];
const currentProtocol = 3;
const phaseLabels = new Map([
  ['商品を入れたあと', '商品投入のあとの閉鎖'],
  ['箱を回したあと', '箱を回したあとの閉鎖'],
]);
const form = get('answers');
const answerButtons = form.querySelectorAll('button[name]');
const reasonQuestion = get('reason-question');
const reasonText = get('reason-text');
const reasonButtons = get('reason-options').querySelectorAll('button');
let state = preview ? null : readProgress();
let submittedAnswers = null;
let pairs = [];
let total = 20;
let activeSide = null;
let requestNumber = 0;
get('preview-notice').hidden = !preview;
get('read-receipt').hidden = preview;
get('restart-survey').hidden = preview;
get('restart-draft').hidden = preview;
if (preview) get('send').textContent = 'プレビューを終了';

function readProgress() {
  try {
    return JSON.parse(localStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

function saveProgress() {
  if (preview) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // A restricted browser can still keep and submit answers in this tab.
  }
}

function show(page, focus = true) {
  if (page === 'transition') markChoice('preference-reflection', state.reflection?.preference);
  if (page === 'review') {
    get('review-count').textContent = total + '組すべてに回答しました。';
    markChoice('speed-reflection', state.reflection?.discrimination);
  }
  for (const id of pages) get(id).hidden = id !== page;
  get('restart-preview').hidden = !preview || page === 'intro';
  window.scrollTo(0, 0);
  if (focus) (page === 'survey' ? get('phase') : get(page).querySelector('h1')).focus();
}

function markChoice(id, value) {
  for (const button of get(id).querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.value === value));
  }
}

async function post(path, body) {
  const response = await fetch(new URL(path, apiOrigin), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(hasInvite ? { Authorization: 'Bearer ' + inviteKey } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 403) throw new Error('invite');
  if (!response.ok) throw new Error('Request failed');
  return response.json();
}

function showAnswers() {
  const answer = (submittedAnswers ?? state.answers)[state.position];
  for (const button of answerButtons) {
    button.disabled = submittedAnswers !== null;
    button.setAttribute('aria-pressed', String(answer?.[button.name] === button.value));
  }
  const pair = pairs[state.position];
  const reason = answer?.reason;
  reasonQuestion.hidden = !pair.askReason || !answer?.easier || (submittedAnswers !== null && !reason);
  reasonQuestion.disabled = submittedAnswers !== null;
  get('reason-phase').textContent = (phaseLabels.get(pair.phase) ?? pair.phase) + 'の5組を振り返って';
  markChoice('reason-options', reason?.choice);
  const other = reason?.choice === 'other';
  get('other-reason').hidden = !other;
  get('reason-options').querySelector('[value="other"]').setAttribute('aria-expanded', String(other));
  reasonText.value = other ? reason.text ?? '' : '';
}

function showPair(focus = true) {
  activeSide = null;
  requestNumber++;
  const pair = pairs[state.position];
  get('phase').textContent = phaseLabels.get(pair.phase) ?? pair.phase;
  get('discrimination-question').hidden = pair.block === 'preference';
  get('preference-question').hidden = pair.block === 'discrimination';
  get('review-banner').hidden = submittedAnswers === null;
  get('progress-label').textContent = (state.position + 1) + ' / ' + total + ' 組';
  get('progress').max = total;
  get('progress').value = state.position + 1;
  get('active-label').textContent = 'A';
  get('active-label').hidden = false;
  get('pause').disabled = true;
  get('pause').textContent = '一時停止';
  for (const side of sides) {
    const video = videos[side];
    video.pause();
    const path = './clips/' + pair[side];
    const movie = pair[side]?.video ?? path + '?v=3';
    video.poster = pair[side]?.poster ?? path.replace(/\.mp4$/, '.jpg') + '?v=3';
    firstFrames[side].src = video.poster;
    if (video.getAttribute('src') !== movie) video.src = movie;
    else if (video.readyState > 0) video.currentTime = 0;
    video.hidden = side !== 'A';
    playButtons[side].setAttribute('aria-pressed', 'false');
  }
  firstFrame.src = firstFrames.A.src;
  firstFrame.hidden = false;
  showAnswers();
  get('media-status').textContent = '';
  get('answer-error').textContent = '';
  get('previous').disabled = state.position === 0;
  get('next').disabled = false;
  get('next').textContent = state.position < total - 1 ? '次の組へ'
    : submittedAnswers ? '閲覧を終了' : '送信内容の確認へ';
  show('survey', focus);
}

function showPosition(focus = true) {
  if (state.review) {
    show('review', focus);
  } else if (pairs[state.position].block === 'discrimination' && !state.perceptionStarted) {
    requestNumber++;
    for (const video of Object.values(videos)) video.pause();
    show('transition', focus);
  } else {
    showPair(focus);
  }
}

function loadSession(upTo) {
  return post('/api/session', {
    id: state.id, protocol: state.protocol ?? currentProtocol, preview,
    answers: state.answers.slice(0, upTo).map(({ easier, earlier }) => ({ easier, earlier })),
  });
}

async function begin(focus) {
  get('start').disabled = true;
  get('network-status').textContent = '';
  try {
    if (!state) {
      state = { id: crypto.randomUUID(), position: 0, answers: [], review: false, done: false };
      saveProgress();
    }
    const session = await loadSession(state.position);
    if (session.submittedAt) {
      state.done = true;
      saveProgress();
      show('done', focus);
      return;
    }
    pairs = session.pairs;
    total = session.total;
    state.protocol = session.protocol;
    saveProgress();
    showPosition(focus);
  } catch (error) {
    get('start').textContent = 'もう一度読み込む';
    get('network-status').textContent = error.message === 'invite'
      ? 'この招待リンクは使えません。案内されたリンクをご確認ください。'
      : 'ページの準備に失敗しました。通信を確認して、もう一度お試しください。';
  } finally {
    get('start').disabled = false;
  }
}

async function play(side) {
  const ticket = ++requestNumber;
  const selected = videos[side];
  for (const key of sides) {
    videos[key].pause();
  }
  get('pause').disabled = true;
  get('pause').textContent = '一時停止';
  get('media-status').textContent = '動画' + side + 'を読み込み中';
  await firstFrames[side].decode().catch(() => {});
  if (ticket !== requestNumber) return;

  activeSide = side;
  firstFrame.src = firstFrames[side].src;
  firstFrame.hidden = false;
  for (const key of sides) {
    videos[key].hidden = key !== side;
    playButtons[key].setAttribute('aria-pressed', String(key === side));
  }
  if (selected.readyState > 0) selected.currentTime = 0;
  get('active-label').hidden = false;
  get('active-label').textContent = side;
  try {
    await selected.play();
    if (ticket !== requestNumber) return;
    const reveal = () => {
      if (ticket !== requestNumber) return;
      firstFrame.hidden = true;
      get('pause').disabled = false;
      get('media-status').textContent = '動画' + side + 'を再生中';
    };
    if (typeof selected.requestVideoFrameCallback === 'function') selected.requestVideoFrameCallback(reveal);
    else requestAnimationFrame(reveal);
  } catch {
    if (ticket !== requestNumber) return;
    get('pause').disabled = true;
    get('media-status').textContent = '動画を再生できませんでした。再生ボタンを押して、もう一度お試しください。';
  }
}

for (const side of sides) {
  playButtons[side].addEventListener('click', () => play(side));
  videos[side].addEventListener('ended', () => {
    if (activeSide !== side) return;
    get('pause').disabled = true;
    get('pause').textContent = '一時停止';
    get('media-status').textContent = '動画' + side + 'の再生が終わりました。';
  });
  videos[side].addEventListener('contextmenu', event => event.preventDefault());
}

get('pause').addEventListener('click', async () => {
  const video = videos[activeSide];
  const ticket = ++requestNumber;
  if (video.paused) {
    try {
      await video.play();
      if (ticket !== requestNumber) return;
      get('pause').textContent = '一時停止';
      get('media-status').textContent = '動画' + activeSide + 'を再生中';
    } catch {
      if (ticket === requestNumber) get('media-status').textContent = '再生ボタンからもう一度お試しください。';
    }
  } else {
    video.pause();
    get('pause').textContent = '再開';
    get('media-status').textContent = '一時停止中';
  }
});

get('start').addEventListener('click', () => begin(true));
get('previous').addEventListener('click', () => {
  if (state.position === 0) return;
  state.position--;
  if (!submittedAnswers) saveProgress();
  showPair();
});

function finishReview() {
  requestNumber++;
  for (const video of Object.values(videos)) video.pause();
  submittedAnswers = null;
  show('done');
}

get('finish-review').addEventListener('click', finishReview);
function restartSurvey() {
  requestNumber++;
  for (const video of Object.values(videos)) video.pause();
  activeSide = null;
  state = null;
  submittedAnswers = null;
  pairs = [];
  total = 20;
  if (!preview) {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // A new comparison can still start in this tab.
    }
  }
  get('age').value = '';
  get('start').disabled = false;
  get('skip-age').setAttribute('aria-pressed', 'false');
  markChoice('gender', undefined);
  get('network-status').textContent = '';
  show('intro');
}
get('restart-survey').addEventListener('click', restartSurvey);
get('restart-preview').addEventListener('click', restartSurvey);
get('restart-draft').addEventListener('click', restartSurvey);
get('read-receipt').addEventListener('click', async () => {
  get('read-receipt').disabled = true;
  get('network-status').textContent = '';
  try {
    const review = await post('/api/session', { id: state.id, review: true });
    pairs = review.pairs;
    total = review.total;
    submittedAnswers = review.answers;
    state.position = 0;
    showPair();
  } catch {
    get('network-status').textContent = '回答を読み込めませんでした。もう一度お試しください。';
  } finally {
    get('read-receipt').disabled = false;
  }
});

get('start-discrimination').addEventListener('click', () => {
  state.perceptionStarted = true;
  saveProgress();
  showPair();
});

for (const [id, key] of [['preference-reflection', 'preference'], ['speed-reflection', 'discrimination']]) {
  for (const button of get(id).querySelectorAll('button')) {
    button.addEventListener('click', () => {
      state.reflection = { ...state.reflection, [key]: button.value };
      markChoice(id, button.value);
      saveProgress();
    });
  }
}
for (const button of get('gender').querySelectorAll('button')) {
  button.addEventListener('click', () => markChoice('gender', button.value));
}

for (const button of answerButtons) {
  button.addEventListener('click', () => {
    const wasHidden = reasonQuestion.hidden;
    const answer = state.answers[state.position] ?? {};
    if (state.protocol >= 2 && answer[button.name] !== button.value) {
      state.answers.splice(state.position + 1);
      pairs.splice(state.position + 1);
    }
    answer[button.name] = button.value;
    state.answers[state.position] = answer;
    showAnswers();
    if (wasHidden && !reasonQuestion.hidden) reasonQuestion.scrollIntoView({ block: 'nearest' });
    get('answer-error').textContent = '';
    saveProgress();
  });
}

for (const button of reasonButtons) {
  button.addEventListener('click', () => {
    const answer = state.answers[state.position];
    if (answer.reason?.choice !== button.value) answer.reason = { choice: button.value };
    showAnswers();
    get('answer-error').textContent = '';
    saveProgress();
    if (button.value === 'other') reasonText.focus();
  });
}

reasonText.addEventListener('input', () => {
  const reason = state.answers[state.position]?.reason;
  if (!submittedAnswers && reason?.choice === 'other') {
    reason.text = reasonText.value;
    saveProgress();
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submittedAnswers) {
    if (state.position === total - 1) finishReview();
    else {
      state.position++;
      showPair();
    }
    return;
  }
  const answer = state.answers[state.position];
  const block = pairs[state.position].block;
  const needsEarlier = block !== 'preference' && !answer?.earlier;
  const needsEasier = block !== 'discrimination' && !answer?.easier;
  if (needsEarlier || needsEasier) {
    get('answer-error').textContent = '選択肢を選んでください。';
    form.querySelector(needsEarlier ? '[name=earlier]' : '[name=easier]').focus();
    return;
  }
  if (pairs[state.position].askReason && !answer.reason?.choice) {
    get('answer-error').textContent = 'タイミングを選ぶときに重視したことを1つ選んでください。';
    reasonButtons[0].focus();
    return;
  }
  if (state.position < total - 1) {
    if (state.protocol >= 2 && !pairs[state.position + 1]) {
      const requestState = state;
      get('next').disabled = true;
      get('previous').disabled = true;
      reasonQuestion.disabled = true;
      for (const button of answerButtons) button.disabled = true;
      try {
        const session = await loadSession(state.position + 1);
        if (state !== requestState) return;
        if (session.submittedAt) {
          state.done = true;
          saveProgress();
          show('done');
          return;
        }
        pairs = session.pairs;
      } catch {
        if (state === requestState) get('answer-error').textContent = '次の組を読み込めませんでした。もう一度「次の組へ」を押してください。';
        return;
      } finally {
        if (state === requestState) {
          get('next').disabled = false;
          get('previous').disabled = state.position === 0;
          reasonQuestion.disabled = false;
          for (const button of answerButtons) button.disabled = false;
        }
      }
    }
    state.position++;
    saveProgress();
    showPosition();
    return;
  }
  requestNumber++;
  for (const video of Object.values(videos)) video.pause();
  state.review = true;
  saveProgress();
  show('review');
});

get('edit').addEventListener('click', () => {
  get('network-status').textContent = '';
  state.review = false;
  saveProgress();
  showPair();
});

get('skip-age').addEventListener('click', () => {
  get('age').value = '';
  get('skip-age').setAttribute('aria-pressed', 'true');
});
get('age').addEventListener('input', () => get('skip-age').setAttribute('aria-pressed', 'false'));

get('submission').addEventListener('submit', async event => {
  event.preventDefault();
  if (preview) {
    get('done-title').textContent = 'プレビューが終わりました';
    show('done');
    return;
  }
  const age = get('age');
  const demographics = {
    age: age.value === '' ? null : age.valueAsNumber,
    gender: get('gender').querySelector('[aria-pressed="true"]')?.value || null,
  };
  const reflection = {
    preference: state.reflection?.preference || null,
    discrimination: state.reflection?.discrimination || null,
  };
  get('send').disabled = true;
  get('edit').disabled = true;
  get('restart-draft').disabled = true;
  get('network-status').textContent = '送信しています…';
  try {
    const receipt = await post('/api/submission', { id: state.id, answers: state.answers, demographics, reflection });
    if (!receipt.submittedAt) throw new Error('Receipt missing');
    state.done = true;
    saveProgress();
    get('network-status').textContent = '';
    show('done');
  } catch {
    get('network-status').textContent = '送信を確認できませんでした。通信を確認して、もう一度「回答を送信する」を押してください。';
  } finally {
    get('send').disabled = false;
    get('edit').disabled = false;
    get('restart-draft').disabled = false;
  }
});

if (inviteRequired && !hasInvite) {
  get('network-status').textContent = '案内された招待リンクから開いてください。';
} else if (state?.done) {
  show('done', false);
} else if (state) {
  begin(false);
} else {
  get('start').disabled = false;
}
