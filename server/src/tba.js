//Blue Alliance API üzerinden doğru takım verilerini çekiyoruz.

export const TBA_BASE = "https://www.thebluealliance.com/api/v3";

function requireTbaKey() {
  const key = process.env.TBA_API_KEY;
  if (!key) throw new Error("TBA_API_KEY is missing in server/.env");
  return key;
}

async function tbaGet(path) {
  const key = requireTbaKey();

  const res = await fetch(`${TBA_BASE}${path}`, {
    headers: {
      "X-TBA-Auth-Key": key,
      "User-Agent": "frc-arch-tool/1.0 (contact: you@example.com)"
    }
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`TBA error ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

// Team number -> team info
export async function getTeamByNumber(teamNumber) {
  // TBA team key format: frc####  (örn frc7672)
  return tbaGet(`/team/frc${teamNumber}/simple`);
}

// Team events for a year (optional)
export async function getTeamEventsByYear(teamNumber, year) {
  return tbaGet(`/team/frc${teamNumber}/events/${year}/simple`);
}
