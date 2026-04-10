export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-MBX-APIKEY',
    };
    
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }
    
    let targetUrl;
    let isBapiRequest = false;
    const path = url.pathname;
    
    if (path.startsWith('/fapi/')) {
      targetUrl = 'https://fapi.binance.com' + path;
    } else if (path.startsWith('/bapi/')) {
      targetUrl = 'https://www.binance.com' + path;
      isBapiRequest = true;
    } else if (path === '/otherPosition') {
      targetUrl = 'https://www.binance.com/bapi/futures/leaderboard/otherPosition';
      isBapiRequest = true;
    } else if (path === '/leaderboard' || path === '/topParticipants') {
      targetUrl = 'https://fapi.binance.com/fapi/v1/leaderboard/topParticipants';
    } else if (path === '/' || path === '') {
      return new Response(JSON.stringify({ 
        status: 'ok', 
        message: 'Binance Leaderboard Proxy',
        endpoints: {
          leaderboard: '/leaderboard or /topParticipants (GET)',
          params: {
            period: '7d, 30d, 90d, ALL',
            symbol: 'BTCUSDT, ETHUSDT, etc (optional)',
            tradeType: 'PERPETUAL'
          }
        }
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    } else {
      targetUrl = 'https://www.binance.com' + path;
    }
    
    if (url.search) {
      targetUrl += url.search;
    }
    
    const fetchOptions = {
      method: request.method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(isBapiRequest ? {
          'Referer': 'https://www.binance.com/',
          'Origin': 'https://www.binance.com',
          'clienttype': 'web',
          'lang': 'en',
        } : {}),
      },
      redirect: 'manual',
    };
    
    if (request.method === 'POST') {
      fetchOptions.body = await request.text();
    }
    
    const apiKey = request.headers.get('X-MBX-APIKEY');
    if (apiKey) {
      fetchOptions.headers['X-MBX-APIKEY'] = apiKey;
    }
    
    try {
      const response = await fetch(targetUrl, fetchOptions);
      const data = await response.text();
      
      return new Response(data, {
        status: response.status,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message }), {
        status: 500,
        headers: corsHeaders,
      });
    }
  },
};
