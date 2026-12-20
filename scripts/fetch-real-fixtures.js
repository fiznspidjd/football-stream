
const https = require('https');
const path = require('path');

const dbPath = process.env.DATABASE_PATH ||
  path.join(__dirname, '../data/football.db');

const db = require('better-sqlite3')(dbPath);

const API_URL = 'https://api.football-data.org/v4/matches';
const UPCOMING_DAYS = 7;

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const token = process.env.FOOTBALL_DATA_API_KEY;

    if (!token) {
      return reject(new Error('Missing API key'));
    }

    const req = https.get(url, {
      headers: { 'X-Auth-Token': token },
      timeout: 15000
    }, res => {
      let body = '';

      res.on('data', chunk => body += chunk);

      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`API HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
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

async function main() {
  try {
    const from = new Date().toISOString().slice(0, 10);
    const end = new Date();
    end.setUTCDate(end.getUTCDate() + UPCOMING_DAYS);
    const to = end.toISOString().slice(0, 10);

    console.log('Fetching matches:', from, to);

    const data = await fetchJSON(
      `${API_URL}?dateFrom=${from}&dateTo=${to}`
    );

    if (!Array.isArray(data.matches)) {
      throw new Error('Invalid API response');
    }

    const fixtures = data.matches.filter(m =>
      ['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED'].includes(m.status)
    );

    if (fixtures.length === 0) {
      console.log('No matches returned. Existing data preserved.');
      return;
    }

    const findMatch = db.prepare(`
      SELECT id FROM matches
      WHERE home_team = ? AND away_team = ?
      AND match_date = ? AND league = ?
      LIMIT 1
    `);

    const insertMatch = db.prepare(`
      INSERT INTO matches
      (home_team, away_team, league, match_date, status)
      VALUES (?, ?, ?, ?, ?)
    `);

    const updateMatch = db.prepare(`
      UPDATE matches SET status = ?
      WHERE id = ?
    `);

    const save = db.transaction(() => {
      let added = 0;
      let updated = 0;

      for (const m of fixtures) {
        const home = m.homeTeam?.name || 'Unknown';
        const away = m.awayTeam?.name || 'Unknown';
        const league = m.competition?.name || 'Football';
        const date = m.utcDate;

        const status = ['IN_PLAY', 'PAUSED'].includes(m.status)
          ? 'live'
          : 'scheduled';

        const existing = findMatch.get(home, away, date, league);

        if (existing) {
          updateMatch.run(status, existing.id);
          updated++;
        } else {
          insertMatch.run(home, away, league, date, status);
          added++;
        }
      }

      console.log('New matches:', added);
      console.log('Updated matches:', updated);
    });

    save();

    console.log('Total matches received:', fixtures.length);
    console.log('Fixture update completed.');

  } catch (err) {
    console.error('Fixture update failed:', err.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

main();
