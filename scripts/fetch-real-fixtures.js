
const https = require('https');
const path = require('path');

const dbPath = process.env.DATABASE_PATH ||
  path.join(__dirname, '../data/football.db');

const db = require('better-sqlite3')(dbPath);

const API_URL = 'https://api.football-data.org/v4/matches';
const UPCOMING_DAYS = 7;

function fetchJSON(url, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const token = process.env.FOOTBALL_DATA_API_KEY;

    if (!token) {
      return reject(new Error('Missing FOOTBALL_DATA_API_KEY'));
    }

    const req = https.get(url, {
      timeout,
      headers: {
        'X-Auth-Token': token,
        'Accept': 'application/json'
      }
    }, (res) => {
      let body = '';

      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error(
            `API HTTP ${res.statusCode}: ${body.slice(0, 300)}`
          ));
        }

        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('API timeout'));
    });
  });
}

async function fetchFixtures() {
  const from = new Date().toISOString().slice(0, 10);

  const endDate = new Date();
  endDate.setUTCDate(endDate.getUTCDate() + UPCOMING_DAYS);

  const to = endDate.toISOString().slice(0, 10);

  const url = `${API_URL}?dateFrom=${from}&dateTo=${to}`;

  console.log('Fetching fixtures:', from, 'to', to);

  const data = await fetchJSON(url);

  if (!Array.isArray(data.matches)) {
    throw new Error('Invalid API response: matches missing');
  }

  return data.matches
    .filter(m => {
      return [
        'SCHEDULED',
        'TIMED',
        'IN_PLAY',
        'PAUSED'
      ].includes(m.status);
    })
    .map(m => ({
      home_team: m.homeTeam?.name || 'Unknown',
      away_team: m.awayTeam?.name || 'Unknown',
      league: m.competition?.name || 'Football',
      match_time: m.utcDate,
      status: ['IN_PLAY', 'PAUSED'].includes(m.status)
        ? 'live'
        : 'scheduled'
    }));
}

function updateDatabase(fixtures) {
  if (fixtures.length === 0) {
    console.log('No fixtures returned. Existing database preserved.');
    return;
  }

  const insertMatch = db.prepare(`
    INSERT INTO matches
    (home_team, away_team, league, match_date, status)
    VALUES (?, ?, ?, ?, ?)
  `);

  const update = db.transaction(() => {
    for (const f of fixtures) {
      insertMatch.run(
        f.home_team,
        f.away_team,
        f.league,
        f.match_time,
        f.status
      );
    }
  });

  update();

  console.log('Saved fixtures:', fixtures.length);
  console.log('Live:', fixtures.filter(f => f.status === 'live').length);
  console.log('Upcoming:', fixtures.filter(f => f.status === 'scheduled').length);
}

async function main() {
  try {
    console.log('Football Fixture Fetcher started');

    const fixtures = await fetchFixtures();

    console.log('Fixtures received:', fixtures.length);

    updateDatabase(fixtures);

    console.log('Finished successfully');
  } catch (err) {
    console.error('Fixture fetch failed:', err.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

main();
