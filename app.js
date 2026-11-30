// ===== ここをご自身のSupabase情報に書き換えてください =====
const SUPABASE_URL = 'https://utgjevcsnbkwlbiycrjj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV0Z2pldmNzbmJrd2xiaXljcmpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwNjA4NzUsImV4cCI6MjExMTYzNjg3NX0.v9jSkZCFgBxcmp6VnydquTPplX6ZsT_QTXQ19jS8cmY';
// ========================================================

const STORAGE_KEY = 'vocaloid_karaoke_user_state_v1';
const state = {
  allSongs: [],
  gachaMode: 'standard',
  currentCardSong: null,
  netCacheKey: '',
  netCacheSongs: [],
  netShownIds: new Set(),
  user: loadUserState()
};

function loadUserState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        sungIds: parsed.sungIds || [],
        favIds: parsed.favIds || [],
        excludedIds: parsed.excludedIds || [],
        history: parsed.history || [],
        customSongs: parsed.customSongs || []
      };
    }
  } catch (_) {}
  return { sungIds: [], favIds: [], excludedIds: [], history: [], customSongs: [] };
}

function saveUserState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.user));
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasJoyTag(song) {
  const v = String(song.joy_tag || '').trim().toLowerCase();
  return v !== '' && v !== 'null' && v !== 'なし' && v !== '×' && v !== 'false';
}

function formatNum(n) {
  return Number(n || 0).toLocaleString('ja-JP');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
}

// Supabaseから1,000件ずつ全件取得
async function fetchAllSongsFromSupabase() {
  const baseUrl = SUPABASE_URL.trim().replace(/\/+$/, '');
  const apiKey = SUPABASE_ANON_KEY.trim();
  const pageSize = 1000;
  let from = 0;
  let results = [];

  while (true) {
    const apiKey = SUPABASE_ANON_KEY.trim();
    const headers = {
      apikey: apiKey,
      Range: `${from}-${from + pageSize - 1}`
    };
    if (apiKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(
      `${SUPABASE_URL.trim().replace(/\/+$/, '')}/rest/v1/songs?select=*&order=view_count.desc`,
      { headers }
    );
    if (!res.ok) throw new Error(`Supabase読込エラー (${res.status})`);
    const batch = await res.json();
    results = results.concat(batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return results;
}

function getMergedSongs() {
  const map = new Map();
  state.allSongs.forEach((s) => map.set(s.video_id, s));
  state.user.customSongs.forEach((s) => {
    if (!map.has(s.video_id)) map.set(s.video_id, s);
  });
  return Array.from(map.values()).sort((a, b) => (b.view_count || 0) - (a.view_count || 0));
}

function populateFilters() {
  const eraSelect = document.getElementById('eraSelect');
  for (let y = 2026; y >= 2006; y--) {
    const opt = document.createElement('option');
    opt.value = `${y}-${y}`;
    opt.textContent = `${y}年`;
    eraSelect.appendChild(opt);
  }

  const vocaloids = new Set();
  getMergedSongs().forEach((s) => {
    if (s.vocaloid) vocaloids.add(s.vocaloid.trim());
  });
  const vocaloidSelect = document.getElementById('vocaloidSelect');
  Array.from(vocaloids)
    .sort((a, b) => a.localeCompare(b, 'ja'))
    .forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      vocaloidSelect.appendChild(opt);
    });
}

function getFilteredSongs() {
  const era = document.getElementById('eraSelect').value;
  const vocaloid = document.getElementById('vocaloidSelect').value;
  const joyOnly = document.getElementById('filterJoy').checked;
  const unsungOnly = document.getElementById('filterUnsung').checked;
  const favOnly = document.getElementById('filterFav').checked;

  let minYear = 0;
  let maxYear = 9999;
  if (era !== 'all') {
    const [a, b] = era.split('-').map(Number);
    minYear = a;
    maxYear = b;
  }

  return getMergedSongs().filter((s) => {
    if (state.user.excludedIds.includes(s.video_id)) return false;
    if (s.year < minYear || s.year > maxYear) return false;
    if (vocaloid && !(s.vocaloid || '').includes(vocaloid)) return false;
    if (joyOnly && !hasJoyTag(s)) return false;
    if (unsungOnly && state.user.sungIds.includes(s.video_id)) return false;
    if (favOnly && !state.user.favIds.includes(s.video_id)) return false;
    return true;
  });
}

function updateCountsAndList() {
  const filtered = getFilteredSongs();
  document.getElementById('matchedCount').textContent = filtered.length;
  renderSongList(filtered);
}

// 年代内ランクを算出して加重抽選
function drawGachaSong() {
  const filtered = getFilteredSongs();
  if (filtered.length === 0) {
    document.getElementById('gachaResult').innerHTML =
      '<div class="empty-msg">条件に一致する曲がありません。フィルターを緩めてみてください。</div>';
    return;
  }

  // 年ごとの再生数順位を計算
  const byYear = {};
  filtered.forEach((s) => {
    if (!byYear[s.year]) byYear[s.year] = [];
    byYear[s.year].push(s);
  });
  const rankMap = new Map();
  Object.values(byYear).forEach((arr) => {
    arr.sort((a, b) => (b.view_count || 0) - (a.view_count || 0));
    arr.forEach((s, idx) => rankMap.set(s.video_id, idx + 1));
  });

  let pool = filtered;
  if (state.gachaMode === 'super') {
    const superPool = filtered.filter(
      (s) => rankMap.get(s.video_id) <= 10 || (s.view_count || 0) >= 500000
    );
    if (superPool.length > 0) pool = superPool;
  }

  let picked;
  if (state.gachaMode === 'standard') {
    const weights = pool.map((s) => {
      const r = rankMap.get(s.video_id) || 999;
      let w = 1;
      if (r <= 5) w = 10;
      else if (r <= 15) w = 5;
      else if (r <= 30) w = 2;
      if ((s.view_count || 0) >= 300000) w += 2;
      return w;
    });
    const total = weights.reduce((a, b) => a + b, 0);
    let rnd = Math.random() * total;
    for (let i = 0; i < pool.length; i++) {
      rnd -= weights[i];
      if (rnd <= 0) {
        picked = pool[i];
        break;
      }
    }
    if (!picked) picked = pool[pool.length - 1];
  } else {
    picked = pool[Math.floor(Math.random() * pool.length)];
  }

  state.currentCardSong = picked;
  renderSongCard(picked, document.getElementById('gachaResult'), false);
}

function renderSongCard(song, container, isNetResult) {
  const isSung = state.user.sungIds.includes(song.video_id);
  const isFav = state.user.favIds.includes(song.video_id);
  const isSavedInLocal =
    state.allSongs.some((s) => s.video_id === song.video_id) ||
    state.user.customSongs.some((s) => s.video_id === song.video_id);

  const joyUrl = `https://www.joysound.com/web/search/song?match=1&keyword=${encodeURIComponent(song.search_title)}`;
  const nicoUrl = `https://www.nicovideo.jp/watch/${encodeURIComponent(song.video_id)}`;
  const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${song.search_title} ${song.vocaloid || 'ボカロ'}`)}`;

  container.innerHTML = `
    <article class="song-card">
      ${song.thumbnail_url ? `<img class="card-thumb" src="${escapeHtml(song.thumbnail_url)}" alt="" loading="lazy">` : ''}
      <div class="card-body">
        <div class="card-badges">
          <span class="pill">${escapeHtml(song.year || '----')}年</span>
          <span class="pill">${escapeHtml(song.vocaloid || 'VOCALOID')}</span>
          ${hasJoyTag(song) ? '<span class="pill joy">JOY配信タグあり</span>' : ''}
          ${isSung ? '<span class="pill sung">歌唱済み</span>' : ''}
        </div>
        <h2 class="card-title">${escapeHtml(song.search_title)}</h2>
        <p class="card-original">${escapeHtml(song.original_title)}</p>
        <div class="card-stats">
          <span>▶ ${formatNum(song.view_count)}</span>
          <span>★ ${formatNum(song.mylist_count)}</span>
          <span>📅 ${escapeHtml(song.posted_at || '-')}</span>
        </div>
        <div class="link-grid">
          <a class="ext-link joy" href="${joyUrl}" target="_blank" rel="noopener">JOYSOUND検索</a>
          <a class="ext-link nico" href="${nicoUrl}" target="_blank" rel="noopener">ニコニコ動画</a>
          <a class="ext-link yt" href="${ytUrl}" target="_blank" rel="noopener">YouTube検索</a>
        </div>
        <div class="action-grid">
          <button class="act-btn ${isSung ? 'active-sung' : ''}" data-act="sung">
            ${isSung ? '✅ 歌った済' : '🎤 歌った！'}
          </button>
          <button class="act-btn ${isFav ? 'active-fav' : ''}" data-act="fav">
            ${isFav ? '★ お気に入り' : '☆ お気に入り'}
          </button>
          ${
            isNetResult && !isSavedInLocal
              ? '<button class="act-btn" data-act="save">💾 リスト保存</button>'
              : '<button class="act-btn" data-act="exclude">🚫 未配信除外</button>'
          }
        </div>
      </div>
    </article>
  `;

  container.querySelector('[data-act="sung"]').addEventListener('click', () => {
    toggleSung(song);
    renderSongCard(song, container, isNetResult);
  });

  container.querySelector('[data-act="fav"]').addEventListener('click', () => {
    toggleFav(song);
    renderSongCard(song, container, isNetResult);
  });

  const saveBtn = container.querySelector('[data-act="save"]');
  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      saveCustomSong(song);
      showToast('このスマホの曲リストに保存しました');
      renderSongCard(song, container, isNetResult);
    });
  }

  const excludeBtn = container.querySelector('[data-act="exclude"]');
  if (excludeBtn) {
    setupTwoTapConfirm(excludeBtn, '🚫 本当に除外？', () => {
      if (!state.user.excludedIds.includes(song.video_id)) {
        state.user.excludedIds.push(song.video_id);
        saveUserState();
        updateCountsAndList();
        showToast('未配信として除外しました');
        container.innerHTML = '<div class="empty-msg">未配信除外しました。次の曲を引いてください。</div>';
      }
    });
  }
}

function setupTwoTapConfirm(btn, confirmLabel, onConfirm) {
  let armed = false;
  let timer = null;
  const originalText = btn.textContent;
  btn.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      btn.textContent = confirmLabel;
      btn.classList.add('confirming');
      timer = setTimeout(() => {
        armed = false;
        btn.textContent = originalText;
        btn.classList.remove('confirming');
      }, 3000);
    } else {
      clearTimeout(timer);
      armed = false;
      btn.classList.remove('confirming');
      onConfirm();
    }
  });
}

function saveCustomSong(song) {
  const exists =
    state.allSongs.some((s) => s.video_id === song.video_id) ||
    state.user.customSongs.some((s) => s.video_id === song.video_id);
  if (!exists) {
    state.user.customSongs.push(song);
    saveUserState();
    updateCountsAndList();
  }
}

function toggleSung(song) {
  saveCustomSong(song);
  const idx = state.user.sungIds.indexOf(song.video_id);
  if (idx === -1) {
    state.user.sungIds.push(song.video_id);
    state.user.history.unshift({
      video_id: song.video_id,
      search_title: song.search_title,
      vocaloid: song.vocaloid,
      sungAt: new Date().toLocaleString('ja-JP', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    });
    showToast('「歌った！」に記録しました');
  } else {
    state.user.sungIds.splice(idx, 1);
    showToast('歌唱済みを解除しました');
  }
  saveUserState();
  updateCountsAndList();
  renderHistory();
}

function toggleFav(song) {
  saveCustomSong(song);
  const idx = state.user.favIds.indexOf(song.video_id);
  if (idx === -1) {
    state.user.favIds.push(song.video_id);
    showToast('お気に入りに追加しました');
  } else {
    state.user.favIds.splice(idx, 1);
    showToast('お気に入りから外しました');
  }
  saveUserState();
  updateCountsAndList();
}

function renderSongList(filtered) {
  const query = document.getElementById('listSearchInput').value.trim().toLowerCase();
  const list = query
    ? filtered.filter((s) =>
        `${s.search_title} ${s.original_title} ${s.vocaloid}`.toLowerCase().includes(query)
      )
    : filtered;

  const container = document.getElementById('songListContainer');
  const sliced = list.slice(0, 150);
  if (sliced.length === 0) {
    container.innerHTML = '<div class="empty-msg">該当する曲がありません</div>';
    return;
  }

  container.innerHTML = sliced
    .map(
      (s) => `
      <div class="list-item">
        <div class="list-item-info">
          <div class="list-item-title">${escapeHtml(s.search_title)}</div>
          <div class="list-item-sub">${escapeHtml(s.year)}年 / ${escapeHtml(s.vocaloid || '-')} / ▶${formatNum(s.view_count)}</div>
        </div>
        <button class="mini-btn" data-id="${escapeHtml(s.video_id)}">選ぶ</button>
      </div>
    `
    )
    .join('');

  container.querySelectorAll('.mini-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = getMergedSongs().find((s) => s.video_id === btn.dataset.id);
      if (target) {
        const detailArea = document.getElementById('listDetailArea');
        renderSongCard(target, detailArea, false);
        detailArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });
}

function renderHistory() {
  const container = document.getElementById('historyContainer');
  if (state.user.history.length === 0) {
    container.innerHTML = '<div class="empty-msg">まだ歌唱履歴がありません</div>';
    return;
  }
  container.innerHTML = state.user.history
    .map((h) => {
      const joyUrl = `https://www.joysound.com/web/search/song?match=1&keyword=${encodeURIComponent(h.search_title)}`;
      return `
        <div class="list-item">
          <div class="list-item-info">
            <div class="list-item-title">${escapeHtml(h.search_title)}</div>
            <div class="list-item-sub">${escapeHtml(h.sungAt)} / ${escapeHtml(h.vocaloid || 'VOCALOID')}</div>
          </div>
          <a class="mini-btn" style="text-decoration:none;" href="${joyUrl}" target="_blank" rel="noopener">JOY検索</a>
        </div>
      `;
    })
    .join('');
}

async function runNetSearch(reuseCache = false) {
  const keyword = document.getElementById('netKeyword').value.trim();
  const [yearFrom, yearTo] = document.getElementById('netEra').value.split('-');
  const vocaloid = document.getElementById('netVocaloid').value;
  const sort = document.getElementById('netSort').value;
  const joyOnly = document.getElementById('netJoyOnly').checked ? '1' : '0';
  const cacheKey = `${keyword}|${yearFrom}|${yearTo}|${vocaloid}|${sort}|${joyOnly}`;
  const statusEl = document.getElementById('netStatus');
  const retryBtn = document.getElementById('netRetryBtn');

  if (!reuseCache || state.netCacheKey !== cacheKey || state.netCacheSongs.length === 0) {
    statusEl.textContent = 'ニコニコ動画APIから取得中...';
    retryBtn.disabled = true;
    try {
      const params = new URLSearchParams({ q: keyword, yearFrom, yearTo, vocaloid, sort, joyOnly });
      const res = await fetch(`/api/nico-search?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '検索失敗');
      state.netCacheKey = cacheKey;
      state.netCacheSongs = data.songs || [];
      state.netShownIds.clear();
      statusEl.textContent = data.fallbackUsed
        ? `JOYタグ絞り込み0件のため自動緩和し、${state.netCacheSongs.length}件取得しました`
        : `${state.netCacheSongs.length}件取得しました（キャッシュ済み）`;
    } catch (err) {
      statusEl.textContent = `エラー: ${err.message}`;
      return;
    }
  }

  let candidates = state.netCacheSongs.filter((s) => !state.netShownIds.has(s.video_id));
  if (candidates.length === 0) {
    state.netShownIds.clear();
    candidates = state.netCacheSongs;
  }
  if (candidates.length === 0) {
    document.getElementById('netResult').innerHTML =
      '<div class="empty-msg">条件に合う動画が見つかりませんでした</div>';
    return;
  }

  const picked = candidates[Math.floor(Math.random() * candidates.length)];
  state.netShownIds.add(picked.video_id);
  retryBtn.disabled = false;
  renderSongCard(picked, document.getElementById('netResult'), true);
}

// イベント初期化
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.tab;
    document.getElementById(`tab-${tab}`).classList.add('active');
    document.getElementById('sharedFilters').style.display =
      tab === 'gacha' || tab === 'list' ? 'block' : 'none';
  });
});

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.gachaMode = btn.dataset.mode;
  });
});

['eraSelect', 'vocaloidSelect', 'filterJoy', 'filterUnsung', 'filterFav'].forEach((id) => {
  document.getElementById(id).addEventListener('change', updateCountsAndList);
});
document.getElementById('listSearchInput').addEventListener('input', updateCountsAndList);
document.getElementById('drawBtn').addEventListener('click', drawGachaSong);
document.getElementById('netSearchBtn').addEventListener('click', () => runNetSearch(false));
document.getElementById('netRetryBtn').addEventListener('click', () => runNetSearch(true));

setupTwoTapConfirm(document.getElementById('resetHistoryBtn'), '本当に全消去？', () => {
  state.user.sungIds = [];
  state.user.history = [];
  saveUserState();
  updateCountsAndList();
  renderHistory();
  showToast('履歴と歌唱済みフラグをリセットしました');
});

// 初回ロード
(async function init() {
  try {
    state.allSongs = await fetchAllSongsFromSupabase();
    document.getElementById('songCountBadge').textContent = `${state.allSongs.length}曲`;
    populateFilters();
    updateCountsAndList();
    renderHistory();
  } catch (err) {
    document.getElementById('songCountBadge').textContent = '読込失敗';
    document.getElementById('gachaResult').innerHTML =
      `<div class="empty-msg">データの読み込みに失敗しました。<br>${escapeHtml(err.message)}<br>app.js の SUPABASE_URL と SUPABASE_ANON_KEY を確認してください。</div>`;
  }
})();
