/* ============================================================
   Transmission — AI sci-fi story generator (client-only)

   Calls the Anthropic Messages API directly from the browser
   (opt-in CORS header), streams the story in, and reads it
   aloud with the browser's built-in speech synthesis.

   Everything lives in the browser. The API key is kept in
   localStorage and sent only to api.anthropic.com.
   ============================================================ */

'use strict';

// ---- constants ----------------------------------------------------------

const API_URL = 'https://api.anthropic.com/v1/messages';
const LS_KEY = 'transmission.apiKey';
const LS_MODEL = 'transmission.model';

// OpenAI text-to-speech (realistic narration)
const OPENAI_TTS_URL = 'https://api.openai.com/v1/audio/speech';
const LS_OPENAI = 'transmission.openaiKey';
const LS_OPENAIVOICE = 'transmission.openaiVoice';
const LS_LIB = 'transmission.library';   // array of saved story metadata (text in LS, audio in IndexedDB)
const LS_DEEP = 'transmission.deepMode'; // '1' when the deep-plan toggle is on
const LS_NARRATE = 'transmission.narrate'; // '1' to auto-make narration on Transmit
const TTS_MODEL = 'gpt-4o-mini-tts';
const TTS_CHAR_LIMIT = 3500; // OpenAI hard limit is 4096 chars per request
const OPENAI_VOICES = [
  ['onyx',    'Onyx — deep, cinematic'],
  ['fable',   'Fable — warm storyteller'],
  ['echo',    'Echo — calm, measured'],
  ['sage',    'Sage — thoughtful'],
  ['ash',     'Ash — gravelly, grounded'],
  ['ballad',  'Ballad — soft, emotive'],
  ['nova',    'Nova — bright, energetic'],
  ['shimmer', 'Shimmer — gentle'],
  ['coral',   'Coral — friendly'],
  ['alloy',   'Alloy — neutral'],
];
const NARRATOR_INSTRUCTIONS =
  'Narrate like a professional audiobook reader for a science-fiction story: ' +
  'natural immersive pacing, clear diction, and subtle emotional inflection. ' +
  'Let tension build where the prose does. Do not rush, and do not read any ' +
  'titles, labels, or metadata aloud as instructions.';

// OpenAI image generation (cover + inline scene art)
const OPENAI_IMG_URL = 'https://api.openai.com/v1/images/generations';
const LS_IMGMODEL = 'transmission.imgModel';
const LS_IMGQUALITY = 'transmission.imgQuality';
const LS_COVER = 'transmission.cover';
const LS_INLINE = 'transmission.inline';
const LS_IMGSTYLE = 'transmission.imgStyle';
const IMG_STYLES = {
  cartoon:   'bold, colorful cartoon comic-book illustration with clean ink outlines, cel shading, and a playful, expressive look',
  anime:     'anime / manga illustration, cel-shaded, dynamic and vibrant',
  storybook: 'soft watercolor storybook illustration, gentle textures, whimsical and warm',
  pixar:     'glossy 3D animated-film style, soft lighting, rounded friendly forms',
  pulp:      'retro mid-century pulp sci-fi cover art, bold flat colors, halftone texture, vintage feel',
  cinematic: 'cinematic painterly concept art, dramatic lighting, highly detailed',
};
function imgStyleSuffix() {
  const s = IMG_STYLES[getImageStyle()] || IMG_STYLES.cartoon;
  return `. Art style: ${s}. No text, no words, no letters, no captions, no watermark, no signature.`;
}
const ART_SYSTEM =
  'You are an art director who writes vivid, concrete image-generation prompts for story illustrations. ' +
  'Each prompt describes only what is visible — setting, subjects, action, lighting, mood, composition, and color — ' +
  'and never includes text, words, letters, captions, or logos in the image. ' +
  'Do not specify a rendering style or medium; that is applied separately.';
const ART_SCHEMA = {
  type: 'object',
  properties: {
    style: { type: 'string' },
    cover: { type: 'string' },
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { after: { type: 'integer' }, prompt: { type: 'string' } },
        required: ['after', 'prompt'],
        additionalProperties: false,
      },
    },
  },
  required: ['style', 'scenes'],
  additionalProperties: false,
};

// Free stock images (Pexels) for Play mode
const PEXELS_URL = 'https://api.pexels.com/v1/search';
const LS_PEXELS = 'transmission.pexelsKey';
const LS_MOTION = 'transmission.motion';   // '0' to disable image motion
const STOCK_QUERIES = {
  'hard science fiction': ['spacecraft interior', 'planet space', 'futuristic technology'],
  'space opera': ['galaxy nebula', 'starfield', 'spaceship'],
  'cyberpunk': ['neon city night', 'futuristic city', 'rain neon'],
  'post-apocalyptic': ['abandoned ruins', 'wasteland', 'overgrown city'],
  'time travel': ['clock abstract', 'light tunnel', 'vortex'],
  'first contact': ['alien landscape', 'nebula', 'desert night sky'],
  'biopunk / genetic': ['laboratory', 'glowing cells', 'bioluminescence'],
  'dystopian': ['brutalist architecture', 'foggy city', 'concrete corridor'],
  'cosmic / sci-fi horror': ['deep space dark', 'deep ocean', 'eerie fog'],
  'solarpunk': ['green futuristic city', 'solar panels', 'lush greenhouse'],
  any: ['science fiction', 'futuristic', 'galaxy stars'],
};

const GENRES = [
  ['any', 'Surprise me'],
  ['hard science fiction', 'Hard SF'],
  ['space opera', 'Space opera'],
  ['cyberpunk', 'Cyberpunk'],
  ['post-apocalyptic', 'Post-apocalyptic'],
  ['time travel', 'Time travel'],
  ['first contact', 'First contact'],
  ['biopunk / genetic', 'Biopunk'],
  ['dystopian', 'Dystopian'],
  ['cosmic / sci-fi horror', 'Cosmic horror'],
  ['solarpunk', 'Solarpunk'],
];

const TONES = [
  ['any', 'Any'],
  ['wondrous and awe-filled', 'Wondrous'],
  ['dark and bleak', 'Dark'],
  ['hopeful', 'Hopeful'],
  ['mysterious and eerie', 'Mysterious'],
  ['philosophical and contemplative', 'Philosophical'],
  ['fast-paced and action-packed', 'Action'],
  ['melancholic and literary', 'Melancholic'],
  ['satirical and wry', 'Satirical'],
];

const LENGTHS = [
  ['short',  'Short  (~1,000 words)',  2800, '900–1,400 words'],
  ['medium', 'Medium (~2,500 words)',  5200, '2,000–3,000 words'],
  ['long',   'Long   (~5,000 words)', 10000, '4,000–6,000 words'],
];

const SURPRISES = [
  'A lighthouse keeper on a tidally-locked planet starts receiving messages from the dark side.',
  "A generation ship's crew discovers the stars outside have never moved — they never left orbit.",
  'Memory can now be bought and sold; a courier transports a dead language across the city.',
  'First contact arrives as a single mathematical proof that, once read, cannot be un-known.',
  'The last human cartographer maps a coastline that the ocean keeps quietly rewriting.',
  'An AI tasked with preserving humanity decides the safest archive is a single perfect day, looped.',
  'Terraforming crews on Mars unearth a thermostat — and someone has been adjusting it.',
  'A diver harvests light from the deep sea; one day the light starts asking to come up.',
];

const SYSTEM_PROMPT = `You are an acclaimed science-fiction author writing original short stories on demand.

Write a COMPLETE short story from the given premise. Requirements:
- Output ONLY the story. No preamble, no commentary, no notes about your process, no "Here is" or "I hope you enjoy". Do not explain or analyze the story afterward.
- Put a short, evocative title on the very first line by itself, then a blank line, then the prose.
- Use plain prose. Separate paragraphs with a blank line. Do not use Markdown headings, asterisks, or bullet points.
- Honor the requested sub-genre, tone, and approximate length.
- Build a coherent, specific world through sensory detail and concrete stakes. Show, don't tell.
- Give it a real arc — a beginning, a turn, and an ending that lands. Not a fragment or a vignette.
- Ground hard-SF premises in plausible science; let space opera and cosmic stories run grander.
- Aim for genuine emotional resonance and at least one idea worth thinking about.`;

// ---- element refs -------------------------------------------------------

const $ = (id) => document.getElementById(id);
const els = {
  premise: $('premise'), genre: $('genre'), tone: $('tone'), length: $('length'),
  deep: $('deepMode'), narrate: $('narrateMode'), cover: $('coverToggle'), inline: $('inlineCount'),
  illustrate: $('illustrateBtn'), imgModel: $('imgModel'), imgQuality: $('imgQuality'), imgStyle: $('imgStyle'),
  generate: $('generateBtn'), stop: $('stopBtn'), surprise: $('surpriseBtn'),
  status: $('status'), story: $('story'),
  play: $('playBtn'), read: $('readBtn'), pause: $('pauseBtn'), stopRead: $('stopReadBtn'),
  voice: $('voice'), copy: $('copyBtn'), save: $('saveBtn'), audio: $('audioBtn'),
  libraryBtn: $('libraryBtn'), libOverlay: $('libraryOverlay'),
  libList: $('libList'), closeLibrary: $('closeLibraryBtn'),
  ledgerBtn: $('ledgerBtn'), ledgerOverlay: $('ledgerOverlay'), ledgerBody: $('ledgerBody'),
  closeLedger: $('closeLedgerBtn'), resetLedger: $('resetLedgerBtn'),
  playOverlay: $('playOverlay'), playStageA: $('playStageA'), playStageB: $('playStageB'),
  playStageWrap: $('playStageWrap'), playText: $('playText'), playStatus: $('playStatus'),
  playToggle: $('playToggleBtn'), playClose: $('playCloseBtn'), playAudio: $('playAudio'),
  settingsBtn: $('settingsBtn'), overlay: $('settingsOverlay'),
  apiKey: $('apiKey'), model: $('model'), openaiKey: $('openaiKey'), pexelsKey: $('pexelsKey'),
  motion: $('motionToggle'),
  saveSettings: $('saveSettingsBtn'), closeSettings: $('closeSettingsBtn'),
  settingsStatus: $('settingsStatus'),
};

// ---- state --------------------------------------------------------------

let storyText = '';          // full accumulated story
let abortCtl = null;         // active generation's AbortController
let currentStoryId = null;   // id for the story currently in the reader
let currentTitle = '';       // parsed title of the current story
let assembledAudio = null;   // Blob of the full narration for the current story (if available)
let assembledUrl = null;     // object URL for assembled playback (revoked on stop)
let currentBody = '';        // story text minus the title line
let currentImages = { cover: null, scenes: [] }; // cover data URL + [{after, url}]
let imgAbort = null;         // active illustration's AbortController
let transmitHalted = false;  // user hit Halt during the full pipeline
let streamInTokens = 0;      // captured from the story stream's usage events
let streamOutTokens = 0;

// ---- key resolution -----------------------------------------------------
// keys.js (window.TRANSMISSION_KEYS) wins if present; otherwise fall back to
// whatever was saved in ⚙ Settings (localStorage).
const fileKeys = window.TRANSMISSION_KEYS || {};
function getAnthropicKey() { return (fileKeys.anthropic || localStorage.getItem(LS_KEY) || '').trim(); }
function getOpenAIKey()    { return (fileKeys.openai    || localStorage.getItem(LS_OPENAI) || '').trim(); }
function getModel()        { return  fileKeys.model     || localStorage.getItem(LS_MODEL) || 'claude-opus-4-8'; }
function getImageModel()   { return localStorage.getItem(LS_IMGMODEL) || 'gpt-image-2'; }
function getImageQuality() { return localStorage.getItem(LS_IMGQUALITY) || 'medium'; }
function getImageStyle()   { return localStorage.getItem(LS_IMGSTYLE) || 'cartoon'; }
function getPexelsKey()    { return (fileKeys.pexels || localStorage.getItem(LS_PEXELS) || '').trim(); }
function getMotion()       { return localStorage.getItem(LS_MOTION) !== '0'; }
function applyMotion()     { document.body.classList.toggle('no-motion', !getMotion()); }

// ---- init ---------------------------------------------------------------

function fillSelect(sel, rows) {
  sel.innerHTML = '';
  for (const r of rows) {
    const o = document.createElement('option');
    o.value = r[0]; o.textContent = r[1];
    sel.appendChild(o);
  }
}

function init() {
  fillSelect(els.genre, GENRES);
  fillSelect(els.tone, TONES);
  fillSelect(els.length, LENGTHS.map((l) => [l[0], l[1]]));
  els.length.value = 'medium';
  els.deep.checked = localStorage.getItem(LS_DEEP) === '1';
  els.narrate.checked = localStorage.getItem(LS_NARRATE) === '1';
  els.cover.checked = localStorage.getItem(LS_COVER) === '1';
  els.inline.value = localStorage.getItem(LS_INLINE) || '0';

  els.model.value = getModel();
  els.apiKey.value = localStorage.getItem(LS_KEY) || '';
  els.openaiKey.value = localStorage.getItem(LS_OPENAI) || '';
  els.imgModel.value = getImageModel();
  els.imgQuality.value = getImageQuality();
  els.imgStyle.value = getImageStyle();
  els.pexelsKey.value = localStorage.getItem(LS_PEXELS) || '';
  els.motion.checked = getMotion();
  applyMotion();

  wireEvents();
  refreshVoicePicker();

  if (!getAnthropicKey()) {
    setStatus('No API key yet — add it in keys.js or ⚙ Settings.', '');
  }
}

function wireEvents() {
  els.generate.addEventListener('click', transmit);
  els.stop.addEventListener('click', haltAll);
  els.surprise.addEventListener('click', () => {
    els.premise.value = SURPRISES[Math.floor(Math.random() * SURPRISES.length)];
    els.premise.focus();
  });
  els.deep.addEventListener('change', () => {
    localStorage.setItem(LS_DEEP, els.deep.checked ? '1' : '0');
  });
  els.narrate.addEventListener('change', () => {
    localStorage.setItem(LS_NARRATE, els.narrate.checked ? '1' : '0');
  });
  els.cover.addEventListener('change', () => {
    localStorage.setItem(LS_COVER, els.cover.checked ? '1' : '0');
  });
  els.inline.addEventListener('change', () => localStorage.setItem(LS_INLINE, els.inline.value));
  els.illustrate.addEventListener('click', illustrate);

  els.play.addEventListener('click', openPlay);
  els.playToggle.addEventListener('click', togglePlay);
  els.playClose.addEventListener('click', closePlay);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.playOverlay.hidden) closePlay();
  });
  els.playOverlay.addEventListener('mousemove', (e) => {
    if (els.playOverlay.hidden || document.body.classList.contains('no-motion')) return;
    const cx = e.clientX / window.innerWidth - 0.5;
    const cy = e.clientY / window.innerHeight - 0.5;
    els.playStageWrap.style.transform = `translate(${(cx * -20).toFixed(1)}px, ${(cy * -16).toFixed(1)}px)`;
  });

  els.settingsBtn.addEventListener('click', openSettings);
  els.closeSettings.addEventListener('click', closeSettings);
  els.saveSettings.addEventListener('click', saveSettings);
  els.overlay.addEventListener('click', (e) => { if (e.target === els.overlay) closeSettings(); });

  els.read.addEventListener('click', startReading);
  els.pause.addEventListener('click', togglePause);
  els.stopRead.addEventListener('click', stopReading);
  els.copy.addEventListener('click', copyStory);
  els.voice.addEventListener('change', () => {
    if (hasOpenAIKey()) localStorage.setItem(LS_OPENAIVOICE, els.voice.value);
  });
  els.save.addEventListener('click', saveStory);
  els.audio.addEventListener('click', downloadAudio);

  els.libraryBtn.addEventListener('click', openLibrary);
  els.closeLibrary.addEventListener('click', closeLibrary);
  els.libOverlay.addEventListener('click', (e) => { if (e.target === els.libOverlay) closeLibrary(); });
  els.libList.addEventListener('click', onLibraryClick);

  els.ledgerBtn.addEventListener('click', openLedger);
  els.closeLedger.addEventListener('click', closeLedger);
  els.resetLedger.addEventListener('click', resetUsage);
  els.ledgerOverlay.addEventListener('click', (e) => { if (e.target === els.ledgerOverlay) closeLedger(); });

  // Ctrl/Cmd+Enter to generate
  els.premise.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') transmit();
  });
}

// ---- settings -----------------------------------------------------------

function openSettings() {
  els.overlay.hidden = false;
  els.apiKey.focus();
  if (fileKeys.anthropic || fileKeys.openai) {
    els.settingsStatus.textContent = 'keys.js is currently providing your keys and overrides anything entered here.';
    els.settingsStatus.className = 'hint';
  }
}
function closeSettings() { els.overlay.hidden = true; els.settingsStatus.textContent = ''; }

function saveSettings() {
  const key = els.apiKey.value.trim();
  localStorage.setItem(LS_KEY, key);
  localStorage.setItem(LS_MODEL, els.model.value);
  localStorage.setItem(LS_OPENAI, els.openaiKey.value.trim());
  localStorage.setItem(LS_IMGMODEL, els.imgModel.value);
  localStorage.setItem(LS_IMGQUALITY, els.imgQuality.value);
  localStorage.setItem(LS_IMGSTYLE, els.imgStyle.value);
  localStorage.setItem(LS_PEXELS, els.pexelsKey.value.trim());
  localStorage.setItem(LS_MOTION, els.motion.checked ? '1' : '0');
  applyMotion();
  els.settingsStatus.textContent = key ? 'Saved ✓' : 'Cleared.';
  els.settingsStatus.className = 'hint ok';
  if (key) setStatus('', '');
  refreshVoicePicker();
  setTimeout(closeSettings, 700);
}

// ---- generation ---------------------------------------------------------

function buildUserPrompt() {
  const premise = els.premise.value.trim();
  const genre = els.genre.value;
  const tone = els.tone.value;
  const len = LENGTHS.find((l) => l[0] === els.length.value);

  let p = `Write an original science-fiction short story.\n\nPremise: ${premise}\n`;
  if (genre !== 'any') p += `Sub-genre: ${genre}\n`;
  if (tone !== 'any') p += `Tone: ${tone}\n`;
  p += `Target length: ${len[3]}.`;
  return { prompt: p, maxTokens: len[2] };
}

async function generate() {
  const key = getAnthropicKey();
  if (!key) { setStatus('Add your Anthropic key in keys.js or ⚙ Settings first.', 'error'); openSettings(); return false; }
  if (!els.premise.value.trim()) { setStatus('Give it a premise to work from.', 'error'); els.premise.focus(); return false; }

  stopReading();
  const { prompt, maxTokens } = buildUserPrompt();
  const model = getModel();

  // new story identity; drop any prior narration / images
  if (imgAbort) imgAbort.abort();
  currentStoryId = uid();
  currentTitle = '';
  currentBody = '';
  assembledAudio = null;
  currentImages = { cover: null, scenes: [] };

  // reset reader
  storyText = '';
  els.story.innerHTML = '<span class="cursor"></span>';
  const cursor = els.story.querySelector('.cursor');

  // Deep plan = adaptive thinking. Thinking tokens count against max_tokens,
  // so give the output budget extra headroom when it's on.
  const deep = els.deep.checked;
  const reqBody = {
    model,
    max_tokens: deep ? maxTokens + 8000 : maxTokens,
    stream: true,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: prompt }],
  };
  if (deep) reqBody.thinking = { type: 'adaptive' };

  let ok = false;
  setGenerating(true);
  setStatus(deep ? 'Planning the story…' : 'Contacting the relay…', 'working');

  abortCtl = new AbortController();
  try {
    const resp = await fetch(API_URL, {
      method: 'POST',
      signal: abortCtl.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(reqBody),
    });

    if (!resp.ok) {
      await handleHttpError(resp);
    } else {
      if (!deep) setStatus('Receiving transmission…', 'working');
      await consumeStream(resp, cursor);
      cursor.remove();
      finishStory();
      setStatus('Story complete.', '');
      addAnthropicUsage(model, streamInTokens, streamOutTokens);
      ok = true;
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      if (cursor) cursor.remove();
      finishStory();
      setStatus('Stopped.', '');
    } else {
      setStatus('Network error: ' + err.message, 'error');
    }
  } finally {
    setGenerating(false);
    abortCtl = null;
  }
  return ok;
}

// One press → the whole transmission: story text, then images, then voice.
async function transmit() {
  transmitHalted = false;
  const ok = await generate();
  if (!ok || transmitHalted) return;

  const wantImages = els.cover.checked || (parseInt(els.inline.value, 10) || 0) > 0;
  const wantVoice = els.narrate.checked && hasOpenAIKey();
  if (!wantImages && !wantVoice) return; // plain text-only run

  els.generate.disabled = true;
  els.stop.hidden = false; // Halt can cancel the image/voice stages too
  try {
    if (wantImages && !transmitHalted) await illustrate();
    if (wantVoice && !transmitHalted) await assembleFullNarration();
    if (!transmitHalted) setStatus('Transmission complete — ▶ Read aloud · 🎬 Play · ★ Save.', '');
  } finally {
    els.stop.hidden = true;
    els.generate.disabled = !storyText.trim();
  }
}

// Halt whichever stage is running.
function haltAll() {
  transmitHalted = true;
  if (abortCtl) abortCtl.abort();
  if (imgAbort) imgAbort.abort();
  if (ttsAbort) ttsAbort.abort();
}

// Parse the server-sent-events stream and append text deltas live.
async function consumeStream(resp, cursor) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  streamInTokens = 0; streamOutTokens = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop(); // keep the last (possibly partial) line

    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      let evt;
      try { evt = JSON.parse(payload); } catch { continue; }

      if (evt.type === 'message_start' && evt.message && evt.message.usage) {
        const us = evt.message.usage;
        streamInTokens = (us.input_tokens || 0) + (us.cache_read_input_tokens || 0) + (us.cache_creation_input_tokens || 0);
      } else if (evt.type === 'message_delta' && evt.usage) {
        streamOutTokens = evt.usage.output_tokens || streamOutTokens;
      } else if (evt.type === 'content_block_start' && evt.content_block) {
        // deep-plan mode emits a thinking block first, then the story text
        if (evt.content_block.type === 'thinking') setStatus('Planning the story…', 'working');
        else if (evt.content_block.type === 'text') setStatus('Receiving transmission…', 'working');
      } else if (evt.type === 'content_block_delta' && evt.delta && evt.delta.type === 'text_delta') {
        storyText += evt.delta.text;
        appendText(evt.delta.text, cursor);
      } else if (evt.type === 'error') {
        throw new Error(evt.error ? evt.error.message : 'stream error');
      }
      // thinking_delta events carry the (omitted) reasoning — intentionally ignored
    }
  }
}

function appendText(text, cursor) {
  const atBottom = els.story.scrollHeight - els.story.scrollTop - els.story.clientHeight < 60;
  cursor.insertAdjacentText('beforebegin', text);
  if (atBottom) els.story.scrollTop = els.story.scrollHeight;
}

async function handleHttpError(resp) {
  let msg = `HTTP ${resp.status}`;
  try {
    const data = await resp.json();
    if (data.error && data.error.message) msg = data.error.message;
  } catch { /* ignore */ }

  if (resp.status === 401) msg = 'Invalid API key — check it in ⚙ Settings.';
  else if (resp.status === 429) msg = 'Rate limited or out of credit. Try again shortly.';
  else if (resp.status === 400 && /credit balance/i.test(msg)) msg = 'Out of credit — top up at platform.claude.com.';

  els.story.innerHTML = '';
  renderEmpty();
  setStatus(msg, 'error');
}

// Split "title line\n\nbody" out of the raw story text.
function parseStory(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  let title = '';
  let body = text;
  const firstIdx = lines.findIndex((l) => l.trim() !== '');
  if (firstIdx !== -1) {
    const candidate = lines[firstIdx].replace(/^#+\s*/, '').trim();
    if (candidate.length <= 80) {
      title = candidate;
      body = lines.slice(firstIdx + 1).join('\n').trim();
    }
  }
  return { title, body };
}

// Freshly generated story: set state, drop any images, render.
function finishStory() {
  if (!storyText.trim()) { renderEmpty(); return; }
  const { title, body } = parseStory(storyText);
  currentTitle = title || 'Untitled transmission';
  currentBody = body;
  currentImages = { cover: null, scenes: [] };
  renderReader();
  updateAudioButtons();
}

function bodyParagraphs() { return currentBody.split(/\n\s*\n/).filter((p) => p.trim()); }

// Rebuild the reader pane from currentTitle / currentBody / currentImages.
function renderReader() {
  els.story.innerHTML = '';
  els.story.scrollTop = 0;

  if (currentImages.cover) els.story.appendChild(figureEl(currentImages.cover, 'cover-fig'));

  if (currentTitle) {
    const h = document.createElement('h1');
    h.className = 'story-title'; h.textContent = currentTitle;
    els.story.appendChild(h);
    const by = document.createElement('div');
    by.className = 'byline'; by.textContent = 'intercepted';
    els.story.appendChild(by);
  }

  bodyParagraphs().forEach((para, i) => {
    const p = document.createElement('p');
    p.className = 'story-p'; p.textContent = para;
    els.story.appendChild(p);
    const scene = currentImages.scenes.find((s) => s.after === i + 1);
    if (scene && scene.url) els.story.appendChild(figureEl(scene.url, 'scene-fig'));
  });
}

function figureEl(src, cls) {
  const fig = document.createElement('figure');
  fig.className = cls;
  const frame = document.createElement('div');
  frame.className = 'img-frame';
  const img = document.createElement('img');
  img.src = src; img.alt = '';
  frame.appendChild(img);
  fig.appendChild(frame);
  return fig;
}

// Enable/disable the per-story toolbar buttons.
function updateAudioButtons() {
  const has = !!storyText.trim();
  els.play.disabled = !has || els.generate.disabled;
  els.read.disabled = !has || els.generate.disabled;
  els.copy.disabled = !has;
  els.save.disabled = !has;
  els.audio.disabled = !has;
  els.illustrate.disabled = !has || !!imgAbort;
}

function renderEmpty() {
  els.story.innerHTML =
    '<div class="empty-state"><p class="empty-glyph">◈</p>' +
    '<p>The channel is silent.</p>' +
    '<p class="empty-hint">Inscribe a premise, then <strong>Transmit</strong>.</p></div>';
  els.play.disabled = true;
  els.read.disabled = true;
  els.copy.disabled = true;
  els.save.disabled = true;
  els.audio.disabled = true;
  els.illustrate.disabled = true;
}

// ---- UI helpers ---------------------------------------------------------

function setStatus(msg, cls) {
  els.status.textContent = msg;
  els.status.className = 'status' + (cls ? ' ' + cls : '');
}

function setGenerating(on) {
  els.generate.disabled = on;
  els.stop.hidden = !on;
  els.surprise.disabled = on;
  const off = on || !storyText.trim();
  els.play.disabled = off;
  els.read.disabled = off;
  els.copy.disabled = off;
  els.save.disabled = off;
  els.audio.disabled = off;
  els.illustrate.disabled = off;
}

async function copyStory() {
  try {
    await navigator.clipboard.writeText(storyText.trim());
    els.copy.textContent = '✓ Copied';
    setTimeout(() => (els.copy.textContent = '⧉ Copy'), 1200);
  } catch {
    setStatus('Copy failed — your browser blocked clipboard access.', 'error');
  }
}

// ---- read aloud ---------------------------------------------------------
// Realistic narration via OpenAI TTS when an OpenAI key is set; otherwise
// falls back to the browser's built-in (robotic) speech synthesis.

function hasOpenAIKey() { return !!getOpenAIKey(); }

function showReadingUI(on) {
  els.read.hidden = on;
  els.pause.hidden = !on;
  els.pause.textContent = '❚❚ Pause';
  els.stopRead.hidden = !on;
}

// Populate the voice dropdown for whichever engine is active.
function refreshVoicePicker() {
  if (hasOpenAIKey()) {
    els.voice.innerHTML = '';
    for (const [val, label] of OPENAI_VOICES) {
      const o = document.createElement('option');
      o.value = val; o.textContent = label;
      els.voice.appendChild(o);
    }
    els.voice.value = localStorage.getItem(LS_OPENAIVOICE) || 'onyx';
    els.voice.disabled = false;
    els.voice.title = 'Narrator voice (OpenAI)';
  } else {
    loadBrowserVoices();
  }
}

function startReading() {
  if (!storyText.trim()) return;
  stopReading();
  if (assembledAudio) { playAssembled(); return; }   // free replay of saved/already-made narration
  if (hasOpenAIKey()) startReadingOpenAI();
  else startReadingBrowser();
}

function playAssembled() {
  ensureAudioEl();
  ttsPlaying = true;
  ttsAssembledMode = true;
  showReadingUI(true);
  assembledUrl = URL.createObjectURL(assembledAudio);
  audioEl.src = assembledUrl;
  setStatus('Narrating…', '');
  audioEl.play().catch(() => setStatus('Click ▶ Read aloud once more to allow audio.', 'error'));
}

function togglePause() {
  if (ttsPlaying && audioEl) {                     // OpenAI path
    if (audioEl.paused) { audioEl.play(); els.pause.textContent = '❚❚ Pause'; }
    else { audioEl.pause(); els.pause.textContent = '▶ Resume'; }
    return;
  }
  if ('speechSynthesis' in window && reading) {     // browser path
    if (speechSynthesis.paused) { speechSynthesis.resume(); els.pause.textContent = '❚❚ Pause'; }
    else { speechSynthesis.pause(); els.pause.textContent = '▶ Resume'; }
  }
}

function stopReading() {
  // OpenAI
  ttsPlaying = false;
  ttsAssembledMode = false;
  if (ttsAbort) { ttsAbort.abort(); ttsAbort = null; }
  if (audioEl) { audioEl.pause(); audioEl.removeAttribute('src'); }
  ttsUrls.forEach((u) => u && URL.revokeObjectURL(u));
  if (assembledUrl) { URL.revokeObjectURL(assembledUrl); assembledUrl = null; }
  ttsUrls = []; ttsFetches = []; ttsBlobs = []; ttsChunks = [];
  // browser
  reading = false;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  showReadingUI(false);
}

// --- OpenAI TTS engine ---------------------------------------------------

let audioEl = null;
let ttsChunks = [];
let ttsFetches = [];   // index -> Promise<blobUrl> (de-dupes / prefetches)
let ttsUrls = [];      // index -> blobUrl (for cleanup)
let ttsBlobs = [];     // index -> Blob (for assembling a single file)
let ttsIndex = 0;
let ttsAbort = null;
let ttsPlaying = false;
let ttsAssembledMode = false; // true while replaying a saved single-blob narration

function ensureAudioEl() {
  if (audioEl) return audioEl;
  audioEl = new Audio();
  audioEl.onended = () => {
    if (!ttsPlaying) return;
    if (ttsAssembledMode) { setStatus('Narration finished.', ''); stopReading(); }
    else playFrom(ttsIndex + 1);
  };
  audioEl.onerror = () => { if (ttsPlaying) { setStatus('Audio playback error.', 'error'); stopReading(); } };
  return audioEl;
}

// Split the story into <= TTS_CHAR_LIMIT chunks on paragraph/sentence breaks.
function chunkForTts(text) {
  const paras = text.replace(/^#+\s*/gm, '').split(/\n\s*\n/);
  const chunks = [];
  let buf = '';
  const flush = () => { if (buf.trim()) chunks.push(buf.trim()); buf = ''; };
  for (const para of paras) {
    if (para.length > TTS_CHAR_LIMIT) {
      const sents = para.match(/[^.!?]+[.!?]*/g) || [para];
      for (const s of sents) {
        if ((buf + s).length > TTS_CHAR_LIMIT) flush();
        buf += s;
      }
    } else {
      if (buf && (buf + '\n\n' + para).length > TTS_CHAR_LIMIT) flush();
      buf += (buf ? '\n\n' : '') + para;
    }
  }
  flush();
  return chunks.length ? chunks : [text];
}

function fetchTts(i) {
  if (ttsFetches[i]) return ttsFetches[i];
  const key = getOpenAIKey();
  const voice = els.voice.value || 'onyx';
  ttsFetches[i] = fetch(OPENAI_TTS_URL, {
    method: 'POST',
    signal: ttsAbort.signal,
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: TTS_MODEL,
      voice,
      input: ttsChunks[i],
      instructions: NARRATOR_INSTRUCTIONS,
      response_format: 'mp3',
    }),
  }).then(async (r) => {
    if (!r.ok) {
      let m = 'HTTP ' + r.status;
      try { const d = await r.json(); if (d.error && d.error.message) m = d.error.message; } catch { /* ignore */ }
      if (r.status === 401) m = 'Invalid OpenAI key — check ⚙ Settings.';
      else if (r.status === 429) m = 'OpenAI rate limit or no credit — check your account.';
      throw new Error(m);
    }
    const blob = await r.blob();
    addTtsUsage(ttsChunks[i].length);
    ttsBlobs[i] = blob;
    const url = URL.createObjectURL(blob);
    ttsUrls[i] = url;
    return url;
  });
  return ttsFetches[i];
}

function startReadingOpenAI() {
  ttsChunks = chunkForTts(storyText);
  ttsFetches = []; ttsUrls = []; ttsBlobs = []; ttsIndex = 0;
  ttsPlaying = true;
  ttsAssembledMode = false;
  ttsAbort = new AbortController();
  ensureAudioEl();
  showReadingUI(true);
  setStatus('Synthesizing narration…', 'working');
  playFrom(0);
}

async function playFrom(i) {
  if (!ttsPlaying) return;
  if (i >= ttsChunks.length) {
    // whole story narrated — keep the assembled audio so it can be saved / replayed free
    if (ttsBlobs.length === ttsChunks.length && ttsBlobs.every(Boolean)) {
      assembledAudio = new Blob(ttsBlobs, { type: 'audio/mpeg' });
    }
    setStatus('Narration finished.', '');
    stopReading();
    return;
  }
  ttsIndex = i;
  if (i === 0 || ttsFetches[i] === undefined) setStatus('Synthesizing narration…', 'working');

  let url;
  try {
    url = await fetchTts(i);
  } catch (e) {
    if (e.name !== 'AbortError') setStatus('Voice error: ' + e.message, 'error');
    stopReading();
    return;
  }
  if (!ttsPlaying) return;

  if (i + 1 < ttsChunks.length) fetchTts(i + 1).catch(() => {}); // prefetch one ahead
  setStatus(`Narrating… (${i + 1}/${ttsChunks.length})`, '');
  audioEl.src = url;
  try {
    await audioEl.play();
  } catch {
    setStatus('Browser blocked autoplay — click ▶ Read aloud once more.', 'error');
  }
}

// --- browser speech-synthesis engine (fallback) --------------------------

let browserVoices = [];
let speakQueue = [];
let speakIdx = 0;
let reading = false;

function loadBrowserVoices() {
  if (!('speechSynthesis' in window)) { els.voice.disabled = true; return; }
  const populate = () => {
    browserVoices = speechSynthesis.getVoices();
    const en = browserVoices.filter((v) => v.lang.startsWith('en'));
    const list = en.length ? en : browserVoices;
    els.voice.innerHTML = '';
    list.forEach((v) => {
      const o = document.createElement('option');
      o.value = 'browser:' + v.name; o.textContent = `${v.name} (${v.lang})`;
      els.voice.appendChild(o);
    });
    els.voice.disabled = list.length === 0;
    els.voice.title = 'Narrator voice (browser) — add an OpenAI key for realism';
  };
  populate();
  speechSynthesis.onvoiceschanged = populate;
}

function chunkForSpeech(text) {
  const clean = text.replace(/^#+\s*/gm, '');
  const parts = clean.match(/[^.!?\n]+[.!?]*[\n]*/g) || [clean];
  const chunks = [];
  let buf = '';
  for (const part of parts) {
    if ((buf + part).length > 240) { if (buf) chunks.push(buf); buf = part; }
    else buf += part;
  }
  if (buf.trim()) chunks.push(buf);
  return chunks.map((c) => c.trim()).filter(Boolean);
}

function pickBrowserVoice() {
  const val = els.voice.value || '';
  const name = val.startsWith('browser:') ? val.slice(8) : val;
  return browserVoices.find((v) => v.name === name) ||
         browserVoices.find((v) => v.lang.startsWith('en')) || null;
}

function startReadingBrowser() {
  if (!('speechSynthesis' in window)) { setStatus('No speech engine available.', 'error'); return; }
  speechSynthesis.cancel();
  speakQueue = chunkForSpeech(storyText);
  speakIdx = 0;
  reading = true;
  showReadingUI(true);
  speakNext();
}

function speakNext() {
  if (!reading || speakIdx >= speakQueue.length) { stopReading(); return; }
  const u = new SpeechSynthesisUtterance(speakQueue[speakIdx]);
  const v = pickBrowserVoice();
  if (v) u.voice = v;
  u.rate = 0.98;
  u.pitch = 1.0;
  u.onend = () => { speakIdx++; speakNext(); };
  u.onerror = () => { speakIdx++; speakNext(); };
  speechSynthesis.speak(u);
}

// ---- illustration (OpenAI images) ---------------------------------------

function numberParagraphs() {
  return bodyParagraphs().map((p, i) => `[${i + 1}] ${p}`).join('\n\n');
}
function clampPara(n) {
  const k = bodyParagraphs().length;
  n = parseInt(n, 10) || 1;
  return Math.max(1, Math.min(k, n));
}

async function illustrate() {
  if (!currentBody.trim()) return;
  if (!hasOpenAIKey()) { setStatus('Add an OpenAI key in ⚙ Settings for images.', 'error'); return; }
  if (!getAnthropicKey()) { setStatus('Need your Anthropic key to write the art prompts.', 'error'); return; }
  const wantCover = els.cover.checked;
  const sceneCount = parseInt(els.inline.value, 10) || 0;
  if (!wantCover && sceneCount === 0) {
    setStatus('Turn on Cover image or pick an inline-scene count first.', 'error');
    return;
  }

  imgAbort = new AbortController();
  const restore = els.illustrate.textContent;
  els.illustrate.disabled = true;
  els.illustrate.textContent = '🖼 …';

  try {
    setStatus('Art-directing…', 'working');
    const plan = await getArtPrompts(wantCover, sceneCount);
    const quality = getImageQuality();
    const suffix = imgStyleSuffix();
    const style = plan.style ? plan.style.trim().replace(/\.?$/, '. ') : '';
    const total = (wantCover && plan.cover ? 1 : 0) + (plan.scenes ? plan.scenes.length : 0);
    let done = 0;

    if (wantCover && plan.cover) {
      done++;
      setStatus(`Painting cover… (${done}/${total})`, 'working');
      currentImages.cover = await genImage(style + plan.cover + suffix, '1024x1536', quality);
      renderReader();
    }
    for (const sc of (plan.scenes || [])) {
      done++;
      setStatus(`Painting scenes… (${done}/${total})`, 'working');
      const url = await genImage(style + sc.prompt + suffix, '1536x1024', quality);
      currentImages.scenes.push({ after: clampPara(sc.after), url });
      currentImages.scenes.sort((a, b) => a.after - b.after);
      renderReader();
    }
    setStatus('Illustrated. Hit ★ Save to keep the images with the story.', '');
  } catch (e) {
    if (e.name !== 'AbortError') setStatus('Image error: ' + e.message, 'error');
  } finally {
    imgAbort = null;
    els.illustrate.textContent = restore;
    updateAudioButtons();
  }
}

// Ask Claude (as art director) for a shared style + cover + scene prompts.
async function getArtPrompts(wantCover, sceneCount) {
  const want = [];
  want.push('"style": one or two sentences describing a shared visual style, world look, and any recurring character\'s appearance, so every image stays consistent');
  if (wantCover) want.push('"cover": a single dramatic book-cover illustration prompt (vertical/portrait composition)');
  want.push(`"scenes": an array of exactly ${sceneCount} object(s), each {"after": <a paragraph number from the story>, "prompt": "a scene illustration"}, set at vivid story moments and spread in order across the story`);

  const user =
    `Title: ${currentTitle}\nSub-genre: ${els.genre.value}\nTone: ${els.tone.value}\n\n` +
    `Story (paragraphs are numbered):\n\n${numberParagraphs()}\n\n` +
    `Return a JSON object with: { ${want.join(', ')} }. ` +
    (sceneCount === 0 ? 'Use an empty array for "scenes". ' : '') +
    'Every prompt must be purely visual with no text or words shown in the image.';

  const resp = await fetch(API_URL, {
    method: 'POST',
    signal: imgAbort.signal,
    headers: {
      'content-type': 'application/json',
      'x-api-key': getAnthropicKey(),
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: getModel(),
      max_tokens: 2000,
      system: ART_SYSTEM,
      output_config: { format: { type: 'json_schema', schema: ART_SCHEMA } },
      messages: [{ role: 'user', content: user }],
    }),
  });
  if (!resp.ok) {
    let m = 'HTTP ' + resp.status;
    try { const d = await resp.json(); if (d.error && d.error.message) m = d.error.message; } catch { /* ignore */ }
    throw new Error(m);
  }
  const data = await resp.json();
  if (data.usage) addAnthropicUsage(getModel(), data.usage.input_tokens, data.usage.output_tokens);
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return JSON.parse(text); }
  catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('could not read the art plan');
    return JSON.parse(m[0]);
  }
}

async function genImage(prompt, size, quality) {
  const resp = await fetch(OPENAI_IMG_URL, {
    method: 'POST',
    signal: imgAbort.signal,
    headers: { 'Authorization': 'Bearer ' + getOpenAIKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: getImageModel(), prompt, size, quality, n: 1 }),
  });
  if (!resp.ok) {
    let m = 'HTTP ' + resp.status;
    try { const d = await resp.json(); if (d.error && d.error.message) m = d.error.message; } catch { /* ignore */ }
    if (resp.status === 401) m = 'Invalid OpenAI key.';
    throw new Error(m);
  }
  const data = await resp.json();
  const b64 = data.data && data.data[0] && data.data[0].b64_json;
  if (!b64) throw new Error('no image returned');
  addImageUsage(quality, size);
  return 'data:image/png;base64,' + b64;
}

// ---- play mode (full-screen narrated viewer) ----------------------------

let playSentences = [];      // [{el, len, startFrac, endFrac}]
let playSlides = [];         // ordered image URLs (AI + stock)
let playSlideIndex = -1;
let stageToggle = true;      // which stage layer receives the next image
let activeSentence = -1;
let usingAudio = false;
let theaterAudio = null;
let theaterRaf = 0;
let theaterPaused = false;
let theaterEnded = false;
let theaterDuration = 0;     // seconds (no-audio timed mode)
let theaterStart = 0;        // performance.now() reference
let theaterElapsed = 0;      // ms elapsed at pause (timed mode)

// Pull a batch of free stock photos (Pexels) keyed off the sub-genre.
async function fetchStock(count) {
  const key = getPexelsKey();
  if (!key) return [];
  const queries = STOCK_QUERIES[els.genre.value] || STOCK_QUERIES.any;
  const per = Math.max(4, Math.ceil(count / queries.length) + 2);
  const urls = [];
  for (const q of queries) {
    try {
      const r = await fetch(`${PEXELS_URL}?query=${encodeURIComponent(q)}&per_page=${per}&orientation=landscape`,
        { headers: { Authorization: key } });
      if (!r.ok) continue;
      const d = await r.json();
      for (const p of (d.photos || [])) {
        const u = p.src && (p.src.large || p.src.large2x || p.src.medium);
        if (u) urls.push(u);
      }
    } catch { /* ignore */ }
  }
  for (let i = urls.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [urls[i], urls[j]] = [urls[j], urls[i]];
  }
  return urls.slice(0, count);
}

async function openPlay() {
  if (!currentBody.trim()) return;
  stopReading();
  if (imgAbort) imgAbort.abort();
  theaterEnded = false; theaterPaused = false;
  activeSentence = -1; playSlideIndex = -1; stageToggle = true;
  els.playStageA.classList.remove('show'); els.playStageB.classList.remove('show');
  els.playStageA.style.backgroundImage = ''; els.playStageB.style.backgroundImage = '';

  buildPlayText();
  els.playOverlay.hidden = false;
  document.body.style.overflow = 'hidden';
  setPlayStatus('Preparing…');

  let stock = [];
  if (getPexelsKey()) { setPlayStatus('Fetching stock images…'); try { stock = await fetchStock(12); } catch { /* ignore */ } }
  if (els.playOverlay.hidden) return; // closed during prep
  buildSlides(stock);
  if (playSlides.length) showSlide(0);

  let audioBlob = assembledAudio;
  if (!audioBlob && hasOpenAIKey()) {
    setPlayStatus('Synthesizing narration…');
    try { audioBlob = await assembleFullNarration(); } catch { /* ignore */ }
  }
  if (els.playOverlay.hidden) return;
  setPlayStatus('');
  startPlayback(audioBlob);
}

function buildPlayText() {
  els.playText.innerHTML = '';
  els.playText.scrollTop = 0;
  playSentences = [];
  const PAUSE = 10;        // per-sentence pause weight (≈ the gap the voice leaves)
  // The narration speaks the title first, so it must occupy the timeline too —
  // otherwise the highlight races ahead of the voice by the title's duration.
  if (currentTitle) {
    const h = document.createElement('div');
    h.className = 'play-title'; h.textContent = currentTitle;
    els.playText.appendChild(h);
    playSentences.push({ el: h, len: currentTitle.length + 55 });
  }
  bodyParagraphs().forEach((para) => {
    const p = document.createElement('p');
    p.className = 'play-p';
    (para.match(/[^.!?]+[.!?]*/g) || [para]).forEach((s) => {
      const t = s.trim();
      if (!t) return;
      const span = document.createElement('span');
      span.className = 'play-s'; span.textContent = t + ' ';
      p.appendChild(span);
      playSentences.push({ el: span, len: t.length + PAUSE });
    });
    els.playText.appendChild(p);
  });
  const total = playSentences.reduce((a, s) => a + s.len, 0) || 1;
  let acc = 0;
  for (const s of playSentences) { s.startFrac = acc / total; acc += s.len; s.endFrac = acc / total; }
}

function buildSlides(stock) {
  const slides = [];
  if (currentImages.cover) slides.push(currentImages.cover);
  const scenes = currentImages.scenes.map((s) => s.url);
  const n = Math.max(scenes.length, stock.length);
  for (let i = 0; i < n; i++) {
    if (i < scenes.length) slides.push(scenes[i]);
    if (i < stock.length) slides.push(stock[i]);
  }
  playSlides = slides;
}

function startPlayback(audioBlob) {
  cancelAnimationFrame(theaterRaf);
  if (audioBlob) {
    usingAudio = true;
    theaterAudio = els.playAudio;
    if (theaterAudio.src) URL.revokeObjectURL(theaterAudio.src);
    theaterAudio.src = URL.createObjectURL(audioBlob);
    theaterAudio.play().then(() => {
      els.playToggle.textContent = '❚❚';
      theaterRaf = requestAnimationFrame(playLoop);
    }).catch(() => {
      els.playToggle.textContent = '▶';
      setPlayStatus('Tap ▶ to start');
    });
  } else {
    usingAudio = false;
    const words = (currentBody.match(/\S+/g) || []).length;
    theaterDuration = Math.max(8, words * 0.4);
    theaterElapsed = 0;
    theaterStart = performance.now();
    els.playToggle.textContent = '❚❚';
    theaterRaf = requestAnimationFrame(playLoop);
  }
}

function playLoop() {
  let p;
  if (usingAudio) {
    const d = theaterAudio.duration;
    p = (d && isFinite(d)) ? theaterAudio.currentTime / d : 0;
  } else {
    p = (performance.now() - theaterStart) / (theaterDuration * 1000);
  }
  p = Math.max(0, Math.min(1, p));
  updateProgress(p);
  if (usingAudio ? theaterAudio.ended : p >= 1) { onPlayEnd(); return; }
  theaterRaf = requestAnimationFrame(playLoop);
}

function updateProgress(p) {
  let active = -1;
  for (let i = 0; i < playSentences.length; i++) {
    if (p >= playSentences[i].startFrac && p < playSentences[i].endFrac) { active = i; break; }
  }
  if (active === -1 && p >= 1 && playSentences.length) active = playSentences.length - 1;
  if (active !== activeSentence) {
    if (activeSentence >= 0 && playSentences[activeSentence]) playSentences[activeSentence].el.classList.remove('active');
    if (active >= 0 && playSentences[active]) {
      const el = playSentences[active].el;
      el.classList.add('active');
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    activeSentence = active;
  }
  if (playSlides.length) {
    const idx = Math.min(playSlides.length - 1, Math.floor(p * playSlides.length));
    if (idx !== playSlideIndex) showSlide(idx);
  }
}

function showSlide(idx) {
  if (!playSlides.length) return;
  playSlideIndex = idx;
  const url = playSlides[idx];
  const incoming = stageToggle ? els.playStageA : els.playStageB;
  const outgoing = stageToggle ? els.playStageB : els.playStageA;
  const pre = new Image();
  pre.onload = () => {
    incoming.style.backgroundImage = `url("${url.replace(/"/g, '%22')}")`;
    incoming.className = 'play-stage kb-' + (idx % 4) + ' show'; // restart with a fresh drift direction
    outgoing.classList.remove('show');
  };
  pre.src = url;
  stageToggle = !stageToggle;
}

function togglePlay() {
  if (theaterEnded) { restartPlay(); return; }
  if (usingAudio) {
    if (theaterAudio.paused) {
      theaterAudio.play().then(() => {
        els.playToggle.textContent = '❚❚'; setPlayStatus('');
        theaterRaf = requestAnimationFrame(playLoop);
      }).catch(() => {});
    } else {
      theaterAudio.pause();
      els.playToggle.textContent = '▶';
      cancelAnimationFrame(theaterRaf);
    }
  } else if (theaterPaused) {
    theaterPaused = false;
    theaterStart = performance.now() - theaterElapsed;
    els.playToggle.textContent = '❚❚';
    theaterRaf = requestAnimationFrame(playLoop);
  } else {
    theaterPaused = true;
    theaterElapsed = performance.now() - theaterStart;
    els.playToggle.textContent = '▶';
    cancelAnimationFrame(theaterRaf);
  }
}

function onPlayEnd() {
  theaterEnded = true;
  cancelAnimationFrame(theaterRaf);
  els.playToggle.textContent = '↻';
}

function restartPlay() {
  theaterEnded = false;
  activeSentence = -1;
  playSlideIndex = -1;
  if (usingAudio && theaterAudio) {
    theaterAudio.currentTime = 0;
    theaterAudio.play().catch(() => {});
  } else {
    theaterElapsed = 0; theaterPaused = false; theaterStart = performance.now();
  }
  if (playSlides.length) showSlide(0);
  els.playToggle.textContent = '❚❚';
  theaterRaf = requestAnimationFrame(playLoop);
}

function closePlay() {
  cancelAnimationFrame(theaterRaf);
  if (theaterAudio) {
    theaterAudio.pause();
    if (theaterAudio.src) { URL.revokeObjectURL(theaterAudio.src); theaterAudio.removeAttribute('src'); }
  }
  els.playOverlay.hidden = true;
  els.playStageWrap.style.transform = '';
  document.body.style.overflow = '';
}

function setPlayStatus(t) { els.playStatus.textContent = t; }

// ---- usage ledger -------------------------------------------------------
// Estimated spend, accumulated in localStorage and tallied per API call.

const LS_USAGE = 'transmission.usage';
const PRICE_ANTHROPIC = {            // $ per 1M tokens
  'claude-opus-4-8':   { in: 5, out: 25 },
  'claude-opus-4-7':   { in: 5, out: 25 },
  'claude-sonnet-4-6': { in: 3, out: 15 },
  'claude-haiku-4-5':  { in: 1, out: 5 },
};
const TTS_PER_CHAR = 12 / 1e6;       // ~$12 / 1M chars (gpt-4o-mini-tts estimate)
const IMG_BASE = { low: 0.04, medium: 0.06, high: 0.08 }; // per 1024² image (gpt-image-2)

function blankUsage() { return { aIn: 0, aOut: 0, aCost: 0, ttsChars: 0, ttsCost: 0, imgCount: 0, imgCost: 0, since: Date.now() }; }
function getUsage() { try { return JSON.parse(localStorage.getItem(LS_USAGE)) || blankUsage(); } catch { return blankUsage(); } }
function mergeUsage(delta) {
  const u = getUsage();
  for (const k in delta) u[k] = (u[k] || 0) + delta[k];
  localStorage.setItem(LS_USAGE, JSON.stringify(u));
  if (!els.ledgerOverlay.hidden) renderLedger();
}
function addAnthropicUsage(model, inTok, outTok) {
  const p = PRICE_ANTHROPIC[model] || PRICE_ANTHROPIC['claude-opus-4-8'];
  mergeUsage({ aIn: inTok || 0, aOut: outTok || 0, aCost: ((inTok || 0) * p.in + (outTok || 0) * p.out) / 1e6 });
}
function addTtsUsage(chars) { mergeUsage({ ttsChars: chars || 0, ttsCost: (chars || 0) * TTS_PER_CHAR }); }
function addImageUsage(quality, size) {
  const base = IMG_BASE[quality] || IMG_BASE.medium;
  const factor = (size && size !== '1024x1024') ? 1.5 : 1; // non-square ≈ 1.5× the pixels
  mergeUsage({ imgCount: 1, imgCost: base * factor });
}

function openLedger() { renderLedger(); els.ledgerOverlay.hidden = false; }
function closeLedger() { els.ledgerOverlay.hidden = true; }
function resetUsage() { localStorage.setItem(LS_USAGE, JSON.stringify(blankUsage())); renderLedger(); }

function renderLedger() {
  const u = getUsage();
  const total = u.aCost + u.ttsCost + u.imgCost;
  const fmt = (n) => '$' + (n < 0.1 ? n.toFixed(3) : n.toFixed(2));
  const since = new Date(u.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const row = (k, sub, v) => `<div class="ledger-row"><span class="lk">${k}<small>${sub}</small></span><span class="lv">${v}</span></div>`;
  els.ledgerBody.innerHTML =
    row('Stories &amp; prompts', `${(u.aIn + u.aOut).toLocaleString()} tokens · Anthropic`, fmt(u.aCost)) +
    row('Narration', `${u.ttsChars.toLocaleString()} chars · OpenAI TTS`, fmt(u.ttsCost)) +
    row('Images', `${u.imgCount} generated · OpenAI`, fmt(u.imgCost)) +
    `<div class="ledger-row total"><span class="lk">Total (est.)</span><span class="lv">${fmt(total)}</span></div>` +
    `<div class="ledger-since">since ${since}</div>`;
}

// ---- library + saving --------------------------------------------------
// Story text + metadata live in localStorage; narration audio (Blobs, too
// big for localStorage) lives in IndexedDB keyed by story id.

function saveStory() {
  if (!storyText.trim()) return;
  if (!currentStoryId) currentStoryId = uid();
  const lib = loadLibrary();
  let entry = lib.find((s) => s.id === currentStoryId);
  if (!entry) { entry = { id: currentStoryId, createdAt: Date.now(), hasAudio: false, hasImages: false }; lib.unshift(entry); }
  entry.title = currentTitle || 'Untitled transmission';
  entry.text = storyText;
  entry.premise = els.premise.value.trim();
  entry.genre = els.genre.value;
  entry.tone = els.tone.value;
  entry.length = els.length.value;
  entry.model = getModel();
  saveLibrary(lib);

  const hasImg = !!(currentImages.cover || currentImages.scenes.length);
  if (assembledAudio) {
    idbPut('audio', currentStoryId, assembledAudio).then(() => markLib(currentStoryId, 'hasAudio')).catch(() => {});
  }
  if (hasImg) {
    idbPut('images', currentStoryId, currentImages).then(() => markLib(currentStoryId, 'hasImages')).catch(() => {});
  }
  flash(els.save, (assembledAudio || hasImg) ? '★ Saved ✓' : '★ Saved');
}

function markLib(id, field) {
  const l = loadLibrary();
  const e = l.find((s) => s.id === id);
  if (e) { e[field] = true; saveLibrary(l); }
}

// Build a single MP3 for the current story (reusing the one already made, or
// synthesizing every chunk now), then trigger a file download.
async function downloadAudio() {
  if (!storyText.trim()) return;
  const prev = els.audio.textContent;
  els.audio.disabled = true;
  els.audio.textContent = '…';
  const blob = await assembleFullNarration();
  els.audio.textContent = prev;
  els.audio.disabled = false;
  if (!blob) return;
  triggerDownload(blob, fileBase(currentTitle) + '.mp3');
}

async function assembleFullNarration() {
  if (assembledAudio) return assembledAudio;
  if (!hasOpenAIKey()) { setStatus('Add an OpenAI key in ⚙ Settings to make audio.', 'error'); return null; }
  stopReading();
  ttsChunks = chunkForTts(storyText);
  ttsFetches = []; ttsUrls = []; ttsBlobs = [];
  ttsAbort = new AbortController();
  setStatus('Synthesizing full narration…', 'working');
  try {
    for (let i = 0; i < ttsChunks.length; i++) await fetchTts(i);
  } catch (e) {
    if (e.name !== 'AbortError') setStatus('Audio error: ' + e.message, 'error');
    return null;
  }
  assembledAudio = new Blob(ttsBlobs, { type: 'audio/mpeg' });
  ttsUrls.forEach((u) => u && URL.revokeObjectURL(u));
  ttsUrls = []; ttsFetches = []; ttsBlobs = []; ttsChunks = [];
  setStatus('Audio ready.', '');
  return assembledAudio;
}

// --- library modal ---

function openLibrary() { renderLibrary(); els.libOverlay.hidden = false; }
function closeLibrary() { els.libOverlay.hidden = true; }

function renderLibrary() {
  const lib = loadLibrary();
  if (!lib.length) {
    els.libList.innerHTML = '<p class="empty-lib">No saved stories yet.<br>Generate one and hit ★ Save.</p>';
    return;
  }
  els.libList.innerHTML = '';
  for (const s of lib) {
    const date = new Date(s.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const snippet = s.text.replace(/^[^\n]*\n+/, '').replace(/\s+/g, ' ').trim().slice(0, 150);
    const card = document.createElement('div');
    card.className = 'lib-card';
    card.innerHTML =
      '<div class="lib-head"><h3>' + escapeHtml(s.title) + '</h3>' +
      (s.hasAudio ? '<span class="lib-audio" title="Has saved narration">♪</span>' : '') +
      (s.hasImages ? '<span class="lib-audio" title="Has images">🖼</span>' : '') + '</div>' +
      '<p class="lib-meta">' + date + (s.genre && s.genre !== 'any' ? ' · ' + escapeHtml(s.genre) : '') + '</p>' +
      '<p class="lib-snip">' + escapeHtml(snippet) + '…</p>' +
      '<div class="lib-actions">' +
        '<button class="ghost" data-act="open" data-id="' + s.id + '">Open</button>' +
        (s.hasAudio ? '<button class="ghost" data-act="audio" data-id="' + s.id + '">⬇ Audio</button>' : '') +
        '<button class="ghost" data-act="txt" data-id="' + s.id + '">⬇ .txt</button>' +
        '<button class="ghost del" data-act="del" data-id="' + s.id + '">🗑 Delete</button>' +
      '</div>';
    els.libList.appendChild(card);
  }
}

function onLibraryClick(e) {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const { id, act } = btn.dataset;
  if (act === 'open') openSaved(id);
  else if (act === 'del') deleteSaved(id);
  else if (act === 'txt') downloadTxt(id);
  else if (act === 'audio') downloadSavedAudio(id);
}

async function openSaved(id) {
  const s = loadLibrary().find((x) => x.id === id);
  if (!s) return;
  stopReading();
  if (imgAbort) imgAbort.abort();
  currentStoryId = s.id;
  assembledAudio = null;
  storyText = s.text;
  const { title, body } = parseStory(storyText);
  currentTitle = title || 'Untitled transmission';
  currentBody = body;
  currentImages = { cover: null, scenes: [] };

  els.premise.value = s.premise || '';
  if (s.genre) els.genre.value = s.genre;
  if (s.tone) els.tone.value = s.tone;
  if (s.length) els.length.value = s.length;

  if (s.hasImages) {
    try { const im = await idbGet('images', s.id); if (im) currentImages = im; } catch { /* ignore */ }
  }
  renderReader();
  updateAudioButtons();
  closeLibrary();

  if (s.hasAudio) {
    setStatus('Loading saved narration…', 'working');
    try { assembledAudio = await idbGet('audio', s.id); } catch { /* ignore */ }
    setStatus(assembledAudio
      ? 'Loaded — ▶ Read aloud plays the saved narration (free replay).'
      : 'Story loaded.', '');
  } else {
    setStatus('Story loaded.', '');
  }
}

function deleteSaved(id) {
  saveLibrary(loadLibrary().filter((s) => s.id !== id));
  idbDel('audio', id).catch(() => {});
  idbDel('images', id).catch(() => {});
  if (id === currentStoryId) assembledAudio = null;
  renderLibrary();
}

function downloadTxt(id) {
  const s = loadLibrary().find((x) => x.id === id);
  if (!s) return;
  triggerDownload(new Blob([s.text], { type: 'text/plain' }), fileBase(s.title) + '.txt');
}

async function downloadSavedAudio(id) {
  let blob = null;
  try { blob = await idbGet('audio', id); } catch { /* ignore */ }
  if (!blob) { setStatus('No saved audio for that story.', 'error'); return; }
  const s = loadLibrary().find((x) => x.id === id);
  triggerDownload(blob, fileBase(s && s.title) + '.mp3');
}

// --- small helpers ---

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fileBase(t) {
  return (t || 'transmission').replace(/[^\w \-]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'transmission';
}

function triggerDownload(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function flash(btn, text) {
  const o = btn.textContent;
  btn.textContent = text;
  setTimeout(() => { btn.textContent = o; }, 1200);
}

function loadLibrary() {
  try { return JSON.parse(localStorage.getItem(LS_LIB) || '[]'); } catch { return []; }
}
function saveLibrary(arr) { localStorage.setItem(LS_LIB, JSON.stringify(arr)); }

// IndexedDB stores for narration audio (Blobs) and images (data URLs) —
// both too big for localStorage.
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('transmission', 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbPut(store, key, val) {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(val, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
async function idbGet(store, key) {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readonly');
    const rq = tx.objectStore(store).get(key);
    rq.onsuccess = () => res(rq.result || null);
    rq.onerror = () => rej(rq.error);
  });
}
async function idbDel(store, key) {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

// ---- go -----------------------------------------------------------------

init();

// Register the service worker for offline launch + installability.
// No-ops silently in non-secure contexts (e.g. http://<LAN-ip>) — needs https or localhost.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
