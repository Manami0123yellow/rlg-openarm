const legacyStorageKey = 'packing-timing-study.v1';
const preview = new URLSearchParams(location.search).get('preview') === '1';
const apiOrigin = document.querySelector('meta[name="survey-api-origin"]')?.content || location.origin;
const inviteRequired = apiOrigin !== location.origin;
const inviteKey = new URLSearchParams(location.hash.slice(1)).get('invite');
const hasInvite = /^[0-9a-f]{64}$/.test(inviteKey ?? '');
const get = id => document.getElementById(id);
const introVideo = get('intro-video');
const introPlay = get('intro-play');
const sides = ['A', 'B'];
const videos = { A: get('video-a'), B: get('video-b') };
const firstFrames = { A: new Image(), B: new Image() };
const firstFrame = get('first-frame');
const playButtons = { A: get('play-a'), B: get('play-b') };
const pages = ['intro', 'survey', 'reason', 'transition', 'confidence', 'feedback', 'review', 'done'];
const currentProtocol = 12;
const storageKey = legacyStorageKey + '.protocol-' + currentProtocol;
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
let total = 32;
let activeSide = null;
let requestNumber = 0;
if (preview) {
  get('preview-message').textContent = 'プレビューです。ここで選んだ回答は集計に含まれません。';
  get('restart-preview').textContent = '最初に戻る';
  get('preview-notice').hidden = false;
}
get('read-receipt').hidden = preview;
get('restart-survey').hidden = preview;
get('restart-draft').hidden = preview;
if (preview) get('send').textContent = 'プレビューを終了';

function readProgress() {
  try {
    // Legacy drafts shared one key across questionnaires. Sending an old
    // session ID to the server would restore its original question count.
    const saved = localStorage.getItem(storageKey) ?? localStorage.getItem(legacyStorageKey);
    const draft = JSON.parse(saved);
    return draft?.protocol === currentProtocol ? draft : null;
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

// Local draft only. A trial is the current assignment, not just its ordinal:
// changing an earlier choice can replace every subsequent pair.
let trial = null;
let visibleSince = null;
let playing = null;
function elapsed(trial) {
  return trial.visibleMs + (visibleSince === null ? 0 : Math.round(performance.now() - visibleSince));
}

function checkpoint(stop = false) {
  if (!trial) return;
  if (playing) {
    const time = videos[playing.side].currentTime;
    if (!document.hidden || stop) {
      trial['watch' + playing.side] += Math.max(0, Math.round((time - playing.time) * 1000));
    }
    playing.time = time;
    if (stop) playing = null;
  }
  trial.visibleMs = elapsed(trial);
  visibleSince = stop || document.hidden ? null : performance.now();
  saveProgress();
  if (stop) trial = null;
}

function startTrial() {
  if (preview || submittedAnswers || state.done || !state.activity) return;
  trial = state.activity.trials[state.position] ??= {
    order: '', playsA: 0, playsB: 0, watchA: 0, watchB: 0, pauses: 0,
    visibleMs: 0, firstAnswerMs: null, changes: 0, backs: 0,
  };
  visibleSince = document.hidden ? null : performance.now();
  saveProgress();
}

function trackPlay(side, restart) {
  if (!trial) return;
  if (restart) {
    trial['plays' + side]++;
    if (trial.order.length < 96) trial.order += side;
  }
  playing = { side, time: restart ? 0 : videos[side].currentTime };
  saveProgress();
}
document.addEventListener('visibilitychange', () => {
  if (!state) return;
  if (document.hidden) {
    const side = playing?.side;
    checkpoint(true);
    if (side) {
      videos[side].pause();
      get('pause').textContent = '再開';
    }
  } else if (!trial && !get('survey').hidden) startTrial();
});
window.addEventListener('pagehide', () => checkpoint(true));
window.addEventListener('pageshow', () => {
  if (state && !trial && !get('survey').hidden && !document.hidden) startTrial();
});

function show(page, focus = true) {
  if (page !== 'survey') checkpoint(true);
  if (page === 'intro') {
    get('start').textContent = state ? '回答に戻る' : '比較を始める';
    loadIntroduction();
  }
  else introVideo.pause();
  if (page !== 'survey') {
    requestNumber++;
    for (const video of Object.values(videos)) video.pause();
  }
  if (page === 'transition') {
    markChoice('preference-reflection', state.reflection?.preference);
    get('preference-error').textContent = '';
  }
  if (page === 'confidence') {
    markChoice('speed-reflection', state.reflection?.discrimination);
    get('speed-error').textContent = '';
  }
  if (page === 'feedback') get('feedback-text').value = state.reflection?.feedback ?? '';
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
    signal: AbortSignal.timeout(body.ahead ? 4000 : 15000),
  });
  if (response.status === 403) throw new Error('invite');
  if (!response.ok) throw new Error('Request failed');
  return response.json();
}

function introductionError() {
  get('intro-status').textContent = '図または動画を読み込めませんでした。通信を確認して、もう一度お試しください。';
  get('retry-intro').hidden = false;
}

// Viewing the introductory materials does not create a respondent record.
async function loadIntroduction() {
  get('start').disabled = true;
  get('retry-intro').hidden = true;
  get('intro-materials').hidden = true;
  get('intro-status').textContent = '図と動画を準備しています…';
  try {
    const media = await post('/api/intro', {});
    get('roles').src = media.roles;
    introVideo.poster = media.poster;
    introVideo.src = media.video;
    get('intro-materials').hidden = false;
    get('intro-status').textContent = '';
  } catch (error) {
    if (error.message === 'invite') {
      get('intro-status').textContent = 'この招待リンクは使えません。案内されたリンクをご確認ください。';
      return;
    }
    introductionError();
  }
  get('start').disabled = false;
}

get('retry-intro').addEventListener('click', loadIntroduction);
get('roles').addEventListener('error', introductionError);
get('expand-roles').addEventListener('click', () => {
  get('large-roles').src = get('roles').src;
  get('roles-dialog').showModal();
});
function showIntroPlayback() {
  const playing = !introVideo.paused && !introVideo.ended;
  introPlay.classList.toggle('playing', playing);
  introPlay.setAttribute('aria-label', playing ? '作業の動画を一時停止' :
    introVideo.ended ? '作業の動画をもう一度再生' : '作業の動画を再生');
}
introVideo.addEventListener('error', introductionError);
for (const event of ['play', 'pause', 'ended', 'emptied']) introVideo.addEventListener(event, showIntroPlayback);
introPlay.addEventListener('click', async () => {
  if (!introVideo.paused) {
    introVideo.pause();
    return;
  }
  try {
    if (introVideo.ended) introVideo.currentTime = 0;
    await introVideo.play();
  } catch (error) {
    if (error.name !== 'AbortError') introductionError();
  }
});

function showAnswers() {
  const answer = (submittedAnswers ?? state.answers)[state.position];
  for (const button of answerButtons) {
    button.disabled = submittedAnswers !== null;
    button.setAttribute('aria-pressed', String(answer?.[button.name] === button.value));
  }
}

function needsReason() {
  return pairs[state.position].askReason && (!submittedAnswers || Boolean(submittedAnswers[state.position]?.reason));
}

function showReasonChoice() {
  const reason = (submittedAnswers ?? state.answers)[state.position]?.reason;
  reasonQuestion.disabled = submittedAnswers !== null;
  get('reason-error').textContent = '';
  markChoice('reason-options', reason?.choice);
  const other = reason?.choice === 'other';
  get('other-reason').hidden = !other;
  get('reason-options').querySelector('[value="other"]').setAttribute('aria-expanded', String(other));
  reasonText.value = other ? reason.text ?? '' : '';
}

// Fetch both signed movies immediately. Mobile browsers may ignore preload on
// the hidden player. Keep a small in-memory cache for revisits in this session.
const prepared = new Map();
const ready = {};
function discardMovie(key) {
  const item = prepared.get(key);
  prepared.delete(key);
  item.abort.abort();
  if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
}
function prepareMovie(movie) {
  if (!movie.startsWith(apiOrigin + '/api/media/')) return Promise.resolve(movie);
  const key = new URL(movie).pathname;
  const previous = prepared.get(key);
  if (previous) {
    prepared.delete(key);
    prepared.set(key, previous);
    return previous.promise;
  }
  const item = { abort: new AbortController() };
  prepared.set(key, item);
  const timer = setTimeout(() => item.abort.abort(), 8000);
  item.promise = fetch(movie, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: item.abort.signal,
  }).then(async response => {
    if (response.status !== 200 || !response.headers.get('Content-Type')?.startsWith('video/mp4')) {
      throw new Error('Movie unavailable');
    }
    const blob = await response.blob();
    if (!blob.size || item.abort.signal.aborted) throw new Error('Movie incomplete');
    item.blobUrl = URL.createObjectURL(blob);
    return item.blobUrl;
  }).catch(() => {
    if (prepared.get(key) === item) prepared.delete(key);
    return movie; // Fall back to native playback on slow or restricted networks.
  }).finally(() => clearTimeout(timer));
  return item.promise;
}

// Only the prefix before the visible question is sent. No speculative answers
// or media downloads. Pair identity changes whenever an earlier answer changes.
let upcoming = null;
function prepareNext() {
  if (submittedAnswers || state.protocol !== 12 || state.position >= total - 1 || pairs[state.position + 1]) return;
  const current = pairs[state.position];
  if (upcoming?.current === current) return;
  const request = loadSession(state.position, true).catch(() => null);
  upcoming = { current, request };
}

async function nextSession() {
  const current = pairs[state.position];
  if (upcoming?.current === current) {
    const pending = upcoming;
    const result = await pending.request;
    if (result?.submittedAt) return result;
    if (result?.ahead && result.protocol === state.protocol && result.pairs?.length === 4) {
      const answer = state.answers[state.position];
      const index = current.block === 'preference'
        ? ['A', 'B', 'same', 'unsure'].indexOf(answer.easier)
        : ['A', 'B', 'same', 'unclear'].indexOf(answer.earlier);
      const next = result.pairs[index];
      if (next) return { pairs: [...pairs.slice(0, state.position + 1), next] };
    }
  }
  return loadSession(state.position + 1);
}

function showPair(focus = true) {
  checkpoint(true);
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
    video.removeAttribute('src');
    video.load();
    const pending = prepareMovie(movie).then(source => {
      if (ready[side] === pending) video.src = source;
    });
    ready[side] = pending;
    video.hidden = side !== 'A';
    playButtons[side].setAttribute('aria-pressed', 'false');
  }
  while (prepared.size > 4) discardMovie(prepared.keys().next().value);
  firstFrame.src = firstFrames.A.src;
  firstFrame.hidden = false;
  showAnswers();
  get('media-status').textContent = '';
  get('answer-error').textContent = '';
  get('previous').disabled = Boolean(submittedAnswers) && state.position === 0;
  get('next').disabled = false;
  get('next').textContent = needsReason() ? '次へ' : '次の組へ';
  if (state.position === total - 1) {
    get('next').textContent = submittedAnswers ? '閲覧を終了' : '次へ';
  }
  show('survey', focus);
  startTrial();
  prepareNext();
}

function showPosition(focus = true) {
  if (state.review && !submittedAnswers) {
    // Drafts saved before the split used a single boolean for the last page.
    show(state.review === true ? 'confidence' : state.review, focus);
  } else if (state.onReason && needsReason()) {
    const phase = pairs[state.position].phase;
    get('reason-phase').textContent = phaseLabels.get(phase) ?? phase;
    get('reason-back').disabled = false;
    get('reason-next').disabled = false;
    showReasonChoice();
    show('reason', focus);
  } else if (!submittedAnswers && pairs[state.position].block === 'discrimination' && !state.perceptionStarted) {
    show('transition', focus);
  } else {
    showPair(focus);
  }
}

function loadSession(upTo, ahead = false) {
  return post('/api/session', {
    id: state.id, protocol: state.protocol ?? currentProtocol, preview, ahead,
    answers: state.answers.slice(0, upTo).map(({ easier, earlier }) => ({ easier, earlier })),
  });
}

async function begin(focus) {
  introVideo.pause();
  get('start').disabled = true;
  get('network-status').textContent = '';
  try {
    if (!state) {
      state = { id: crypto.randomUUID(), protocol: currentProtocol, position: 0, answers: [], review: false, done: false,
        activity: preview ? null : { started: Date.now(), trials: [], backCount: 0 } };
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
  checkpoint();
  playing = null;
  const selected = videos[side];
  for (const key of sides) {
    videos[key].pause();
  }
  get('pause').disabled = true;
  get('pause').textContent = '一時停止';
  get('media-status').textContent = '動画' + side + 'を読み込み中';
  await ready[side];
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
    trackPlay(side, true);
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
    checkpoint();
    playing = null;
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
      const resumeTime = video.currentTime;
      await video.play();
      if (ticket !== requestNumber) return;
      trackPlay(activeSide, false);
      if (playing) playing.time = resumeTime;
      get('pause').textContent = '一時停止';
      get('media-status').textContent = '動画' + activeSide + 'を再生中';
    } catch {
      if (ticket === requestNumber) get('media-status').textContent = '再生ボタンからもう一度お試しください。';
    }
  } else {
    video.pause();
    if (trial) trial.pauses++;
    checkpoint();
    playing = null;
    get('pause').textContent = '再開';
    get('media-status').textContent = '一時停止中';
  }
});

get('start').addEventListener('click', () => begin(true));
function countBack(index) {
  if (!submittedAnswers && state.activity) {
    state.activity.backCount++;
    const target = state.activity.trials[index];
    if (target) target.backs++;
  }
}
function goBack() {
  checkpoint(true);
  if (state.onReason) {
    state.onReason = false;
  } else if (!submittedAnswers && state.position === 0) {
    // The introduction is part of this draft, not a new session.
    saveProgress();
    show('intro');
    return;
  } else if (!submittedAnswers && state.perceptionStarted &&
             pairs[state.position].block === 'discrimination' &&
             pairs[state.position - 1]?.block === 'preference') {
    // The reflection between the two blocks shares the first speed trial's index.
    state.perceptionStarted = false;
  } else if (state.position > 0) {
    state.position--;
    countBack(state.position);
    state.onReason = needsReason();
  }
  if (!submittedAnswers) saveProgress();
  showPosition();
}
get('previous').addEventListener('click', goBack);
get('reason-back').addEventListener('click', goBack);
get('transition-back').addEventListener('click', goBack);

function finishReview() {
  submittedAnswers = null;
  show('done');
}

get('finish-review').addEventListener('click', finishReview);
function restartSurvey() {
  for (const side of sides) ready[side] = null;
  for (const key of prepared.keys()) discardMovie(key);
  checkpoint(true);
  activeSide = null;
  state = null;
  submittedAnswers = null;
  pairs = [];
  upcoming = null;
  total = 32;
  if (!preview) {
    try {
      // Do not fall back to a previously completed legacy session on reload.
      localStorage.setItem(storageKey, 'null');
    } catch {
      // A new comparison can still start in this tab.
    }
  }
  get('age').value = '';
  get('feedback-text').value = '';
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
    state.onReason = false;
    showPair();
  } catch {
    get('network-status').textContent = '回答を読み込めませんでした。もう一度お試しください。';
  } finally {
    get('read-receipt').disabled = false;
  }
});

get('start-discrimination').addEventListener('click', () => {
  if (!checkReflection('preference')) return;
  state.perceptionStarted = true;
  saveProgress();
  showPair();
});

const reflectionFields = { preference: 'preference', discrimination: 'speed' };
function checkReflection(key) {
  if (state.reflection?.[key]) return true;
  const id = reflectionFields[key];
  get(id + '-error').textContent = '選択肢を1つ選んでください。';
  get(id + '-reflection').querySelector('button').focus();
  return false;
}

for (const [key, id] of Object.entries(reflectionFields)) {
  for (const button of get(id + '-reflection').querySelectorAll('button')) {
    button.addEventListener('click', () => {
      state.reflection = { ...state.reflection, [key]: button.value };
      markChoice(id + '-reflection', button.value);
      get(id + '-error').textContent = '';
      saveProgress();
    });
  }
}
for (const button of get('gender').querySelectorAll('button')) {
  button.addEventListener('click', () => markChoice('gender', button.value));
}

for (const button of answerButtons) {
  button.addEventListener('click', () => {
    const answer = state.answers[state.position] ?? {};
    if (trial) {
      if (trial.firstAnswerMs === null) trial.firstAnswerMs = elapsed(trial);
      if (answer[button.name] && answer[button.name] !== button.value) trial.changes++;
      checkpoint();
    }
    if (state.protocol >= 2 && answer[button.name] !== button.value) {
      state.activity?.trials.splice(state.position + 1);
      state.answers.splice(state.position + 1);
      pairs.splice(state.position + 1);
      prepareNext();
    }
    answer[button.name] = button.value;
    state.answers[state.position] = answer;
    showAnswers();
    get('answer-error').textContent = '';
    saveProgress();
  });
}

for (const button of reasonButtons) {
  button.addEventListener('click', () => {
    const answer = state.answers[state.position];
    if (answer.reason?.choice !== button.value) answer.reason = { choice: button.value };
    showReasonChoice();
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

form.addEventListener('submit', event => {
  event.preventDefault();
  const answer = (submittedAnswers ?? state.answers)[state.position];
  const block = pairs[state.position].block;
  const needsEarlier = block !== 'preference' && !answer?.earlier;
  const needsEasier = block !== 'discrimination' && !answer?.easier;
  if (!submittedAnswers && (needsEarlier || needsEasier)) {
    get('answer-error').textContent = '選択肢を選んでください。';
    form.querySelector(needsEarlier ? '[name=earlier]' : '[name=easier]').focus();
    return;
  }
  if (needsReason()) {
    state.onReason = true;
    if (!submittedAnswers) saveProgress();
    showPosition();
    return;
  }
  advance();
});

get('reason-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!submittedAnswers && !state.answers[state.position]?.reason?.choice) {
    get('reason-error').textContent = 'タイミングを選ぶときに重視したことを1つ選んでください。';
    reasonButtons[0].focus();
    return;
  }
  advance();
});

async function advance() {
  if (submittedAnswers) {
    if (state.position === total - 1) return finishReview();
    state.onReason = false;
    state.position++;
    showPair();
    return;
  }
  if (state.position < total - 1) {
    if (state.protocol >= 2 && !pairs[state.position + 1]) {
      const requestState = state;
      const error = get(state.onReason ? 'reason-error' : 'answer-error');
      error.textContent = '';
      get('next').disabled = true;
      get('previous').disabled = true;
      get('reason-back').disabled = true;
      get('reason-next').disabled = true;
      reasonQuestion.disabled = true;
      for (const button of answerButtons) button.disabled = true;
      const action = get(state.onReason ? 'reason-next' : 'next');
      const label = action.textContent;
      const waiting = setTimeout(() => { action.textContent = '次の組を準備中…'; }, 180);
      try {
        const session = await nextSession();
        if (state !== requestState) return;
        if (session.submittedAt) {
          state.done = true;
          saveProgress();
          show('done');
          return;
        }
        pairs = session.pairs;
      } catch {
        if (state === requestState) error.textContent = '次の組を読み込めませんでした。もう一度お試しください。';
        return;
      } finally {
        clearTimeout(waiting);
        action.textContent = label;
        if (state === requestState || !state) {
          get('next').disabled = false;
          get('previous').disabled = false;
          get('reason-back').disabled = false;
          get('reason-next').disabled = false;
          reasonQuestion.disabled = false;
          for (const button of answerButtons) button.disabled = false;
        }
      }
    }
    state.onReason = false;
    state.position++;
    saveProgress();
    showPosition();
    return;
  }
  openFinalStep('confidence');
}

function openFinalStep(step) {
  get('network-status').textContent = '';
  state.review = step;
  saveProgress();
  showPosition();
}

get('confidence-back').addEventListener('click', () => { countBack(state.position); openFinalStep(false); });
get('confidence-next').addEventListener('click', () => {
  if (checkReflection('discrimination')) openFinalStep('feedback');
});
get('feedback-text').addEventListener('input', event => {
  state.reflection = { ...state.reflection, feedback: event.target.value };
  saveProgress();
});
get('feedback-back').addEventListener('click', () => openFinalStep('confidence'));
get('feedback-next').addEventListener('click', () => openFinalStep('review'));
get('edit').addEventListener('click', () => openFinalStep('feedback'));

get('skip-age').addEventListener('click', () => {
  get('age').value = '';
  get('skip-age').setAttribute('aria-pressed', 'true');
});
get('age').addEventListener('input', () => get('skip-age').setAttribute('aria-pressed', 'false'));

get('submission').addEventListener('submit', async event => {
  event.preventDefault();
  if (!state.reflection?.discrimination) {
    openFinalStep('confidence');
    return;
  }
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
    feedback: state.reflection?.feedback?.trim() || null,
  };
  get('send').disabled = true;
  get('edit').disabled = true;
  get('restart-draft').disabled = true;
  get('network-status').textContent = '送信しています…';
  try {
    const activity = state.activity && {
      elapsedMs: Math.max(0, Date.now() - state.activity.started),
      backCount: state.activity.backCount, trials: state.activity.trials,
    };
    const receipt = await post('/api/submission', { id: state.id, answers: state.answers, demographics, reflection, activity });
    if (!receipt.submittedAt) throw new Error('Receipt missing');
    state.done = true;
    delete state.activity;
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
  loadIntroduction();
}

// A cached Pages document may still reference the previous script. Check
// the public shell only, never forwarding the invitation or draft contents.
async function checkPublishedVersion() {
  try {
    const url = new URL('./index.html', import.meta.url);
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) return;
    const version = Number((await response.text()).match(/src="\.\/survey\.js\?v=(\d+)"/)?.[1]);
    const current = Number(new URL(import.meta.url).searchParams.get('v'));
    const page = new URL(location.href);
    if (version > current && version > Number(page.searchParams.get('ui'))) {
      page.searchParams.set('ui', String(version));
      location.replace(page);
    }
  } catch {
    // Continue with the already loaded page when the check is unavailable.
  }
}
window.addEventListener('pageshow', event => {
  if (event.persisted || performance.getEntriesByType('navigation')[0]?.transferSize === 0) {
    checkPublishedVersion();
  }
});
