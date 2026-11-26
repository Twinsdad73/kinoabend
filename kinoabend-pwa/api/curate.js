const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestWithRetry(apiKey, prompt) {
  // Probiert zuerst das Hauptmodell, bei Überlastung automatisch erneut und weicht auf Lite aus
  const attempts = [
    { model: 'gemini-3.8-flash', delay: 0 },
    { model: 'gemini-3.8-flash-lite', delay: 500 },
    { model: 'gemini-3.8-flash', delay: 2000 },
    { model: 'gemini-3.8-flash', delay: 3500 }
  ];

  let lastError = 'Die Google-Server sind gerade überlastet. Bitte versuch es gleich noch einmal.';
  let lastStatus = 503;

  for (const attempt of attempts) {
    if (attempt.delay > 0) await sleep(attempt.delay);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${attempt.model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.85,
          responseMimeType: 'application/json'
        }
      })
    });

    const data = await response.json();

    if (response.ok) {
      return { ok: true, data };
    }

    lastStatus = response.status;
    lastError = data?.error?.message || lastError;

    // Nur bei Überlastung (503), Limit (429) oder unbekanntem Fallback-Modell (404) weiterprobieren
    if (![404, 429, 500, 503].includes(response.status)) {
      break;
    }
  }

  return { ok: false, status: lastStatus, error: lastError };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Nur POST-Anfragen erlaubt.' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      error: 'API-Schlüssel fehlt. Bitte hinterlege GEMINI_API_KEY in deinen Vercel-Einstellungen.'
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const film = (body.film || '').trim();
    const mode = (body.mode || 'surprise').trim();

    if (!film) {
      return res.status(400).json({ error: 'Bitte gib einen Filmtitel ein.' });
    }

    const modeInstructions = {
      surprise: 'Wähle eine wirklich überraschende, geistreiche Paarung, auf die kein Standard-Algorithmus käme. Vermeide denselben Regisseur, Fortsetzungen oder offensichtliche Kopien.',
      mood: 'Wähle einen Partnerfilm mit nahezu identischer Atmosphäre/Stimmung, aber aus einem deutlich anderen Jahrzehnt (mindestens 15 Jahre Unterschied) oder einem anderen Land.',
      structure: 'Wähle einen Partnerfilm aus einem anderen Genre, der eine auffallend ähnliche Erzählstruktur, Dramaturgie oder Perspektive nutzt.',
      motif: 'Verbinde beide Filme über ein konkretes, faszinierendes verstecktes Motiv (z. B. ein bestimmter Ort, ein moralisches Dilemma, Einsamkeit, Obsession oder ein visuelles Symbol).',
      contrast: 'Wähle einen reizvollen Kontrast: Zwei Filme, die dasselbe Grundthema aus völlig entgegengesetzten Blickwinkeln, Tonalitäten oder Welten beleuchten.'
    };

    const chosenInstruction = modeInstructions[mode] || modeInstructions.surprise;

    const prompt = `Du bist ein leidenschaftlicher, kenntnisreicher Programmkino-Kurator.
Der Nutzer gibt den Ausgangsfilm "${film}" ein.
Aufgabe: Kuratiere ein erstklassiges Double Feature bestehend aus diesem Ausgangsfilm und EINEM perfekt passenden Partnerfilm.
Kurator-Regel für diesen Modus: ${chosenInstruction}

WICHTIG:
- Identifiziere den Ausgangsfilm korrekt (Originaltitel oder gängiger deutscher Titel, Erscheinungsjahr, Regie, Genre).
- Der Partnerfilm muss ein real existierender, sehenswerter Film sein (Kino-Klassiker, Weltkino, Geheimtipp oder modernes Meisterwerk).
- Antworte ausschließlich auf Deutsch im vorgegebenen JSON-Format.
- Schreibe präzise, filmisch, konkret und ohne leere Werbefloskeln.

Gib ausschließlich dieses JSON-Objekt zurück:
{
  "originalFilm": {
    "title": "Filmtitel",
    "year": 1995,
    "director": "Regisseur/in",
    "genre": "Genre (kurz)",
    "moodTags": ["Tag 1", "Tag 2", "Tag 3"]
  },
  "partnerFilm": {
    "title": "Partnerfilm-Titel",
    "year": 1971,
    "director": "Regisseur/in",
    "genre": "Genre (kurz)",
    "moodTags": ["Tag 1", "Tag 2", "Tag 3"]
  },
  "connectionTitle": "Prägnanter Titel für den Abend (3-6 Wörter)",
  "connectionExplanation": "2 bis 3 gehaltvolle Sätze, warum genau diese beiden Filme zusammen einen starken Abend ergeben.",
  "watchOrderTip": "Kurzer Tipp (1-2 Sätze), welcher Film zuerst laufen sollte und warum."
}`;

    const result = await requestWithRetry(apiKey, prompt);

    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    const rawText = result.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return res.status(500).json({ error: 'Keine Antwort vom Kurator erhalten.' });
    }

    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    return res.status(200).json(parsed);
  } catch (err) {
    return res.status(500).json({
      error: 'Da ging kurz etwas schief beim Kuratieren. Versuch es einfach noch einmal.'
    });
  }
};
