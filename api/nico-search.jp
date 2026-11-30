module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const {
    q = '',
    yearFrom = '2006',
    yearTo = '2026',
    vocaloid = '',
    sort = '-viewCounter',
    joyOnly = '0'
  } = req.query;

  const buildUrl = (useJoy) => {
    const params = new URLSearchParams();
    const keyword = q.trim();
    params.set('q', keyword || 'VOCALOID');
    params.set('targets', keyword ? 'title,tags' : 'tagsExact');
    params.set(
      'fields',
      'contentId,title,tags,viewCounter,mylistCounter,startTime,thumbnailUrl'
    );
    params.set('_sort', sort);
    params.set('_limit', '50');
    params.set('_context', 'vocaloid-karaoke-web');

    const filters = [
      {
        type: 'range',
        field: 'startTime',
        from: `${yearFrom}-01-01T00:00:00+09:00`,
        to: `${yearTo}-12-31T23:59:59+09:00`,
        include_lower: true,
        include_upper: true
      }
    ];

    if (keyword) {
      filters.push({ type: 'equal', field: 'tagsExact', value: 'VOCALOID' });
    }
    if (vocaloid) {
      filters.push({ type: 'equal', field: 'tagsExact', value: vocaloid });
    }
    if (useJoy) {
      filters.push({ type: 'equal', field: 'tagsExact', value: 'JOYSOUND配信中' });
    }

    params.set('jsonFilter', JSON.stringify({ type: 'and', filters }));
    return `https://snapshot.search.nicovideo.jp/api/v2/snapshot/video/contents/search?${params.toString()}`;
  };

  const fetchWithRetry = async (url, retries = 1) => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(url, {
          headers: { 'User-Agent': 'VocaloidKaraokeApp/1.0' },
          signal: controller.signal
        });
        clearTimeout(timer);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
      } catch (err) {
        clearTimeout(timer);
        if (attempt === retries) throw err;
      }
    }
  };

  const cleanTitle = (raw) =>
    (raw || '')
      .replace(/【[^】]*】/g, '')
      .replace(/\[[^\]]*\]/g, '')
      .replace(/［[^］]*］/g, '')
      .replace(/[（(][^）)]*(初音ミク|鏡音|巡音|GUMI|IA|可不|重音テト|結月ゆかり|ずんだもん|オリジナル|MV|PV|歌愛ユキ|flower)[^）)]*[）)]/gi, '')
      .replace(/^(初音ミク|鏡音リン|鏡音レン|巡音ルカ|GUMI|IA|可不|重音テト|結月ゆかり|ずんだもん)[・/／\s\-ー]+/i, '')
      .replace(/\s*[/／｜|]\s*(初音ミク|鏡音リン|鏡音レン|巡音ルカ|GUMI|IA|可不|重音テト|結月ゆかり|ずんだもん).*$/i, '')
      .replace(/\s+/g, ' ')
      .trim() || raw;

  const isExcluded = (item) => {
    const text = `${item.title || ''} ${item.tags || ''}`;
    return /歌ってみた|メドレー|作業用BGM|MMD|カバー|ニコカラ|弾いてみた|踊ってみた|UTAUカバー|替え歌/i.test(text);
  };

  try {
    let fallbackUsed = false;
    let json = await fetchWithRetry(buildUrl(joyOnly === '1'));
    let rows = (json.data || []).filter((item) => !isExcluded(item));

    if (joyOnly === '1' && rows.length === 0) {
      fallbackUsed = true;
      json = await fetchWithRetry(buildUrl(false));
      rows = (json.data || []).filter((item) => !isExcluded(item));
    }

    const songs = rows.map((item) => ({
      video_id: item.contentId,
      year: Number((item.startTime || '').slice(0, 4)) || 0,
      search_title: cleanTitle(item.title),
      original_title: item.title || '',
      vocaloid: vocaloid || 'VOCALOID',
      view_count: Number(item.viewCounter) || 0,
      mylist_count: Number(item.mylistCounter) || 0,
      joy_tag: (item.tags || '').includes('JOYSOUND配信中') ? 'JOYSOUND配信中' : '',
      posted_at: (item.startTime || '').slice(0, 10),
      thumbnail_url: item.thumbnailUrl || ''
    }));

    res.status(200).json({ songs, fallbackUsed });
  } catch (error) {
    res.status(502).json({ error: 'ニコニコ動画APIの取得に失敗しました', detail: error.message });
  }
};
