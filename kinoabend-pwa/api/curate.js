module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Nur POST-Anfragen erlaubt.' });
  }

  const apiKey = process.env.MISTRAL_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      error: 'API-Schlüssel fehlt. Bitte hinterlege MISTRAL_API_KEY in deinen Vercel-Einstellungen.'
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);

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

    const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'mistral-small-latest',
        temperature: 0.85,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'Du bist ein präziser Programmkino-Kurator und antwortest ausschließlich mit validem JSON auf Deutsch.'
          },
          {
            role: 'user',
            content: prompt
          }
        ]
      })
    });

    const data = await response.json();

    if (!response.ok) {
      if (response.status === 429) {
        return res.status(429).json({
          error: 'Kurzzeitiges Limit bei Mistral erreicht. Probier es in ein paar Sekunden nochmal.'
        });
      }
      if (response.status === 401) {
        return res.status(401).json({
          error: 'Der Mistral API-Schlüssel wurde abgelehnt. Bitte prüfe MISTRAL_API_KEY in Vercel.'
        });
      }
      const msg = data?.message || data?.error?.message || 'Fehler bei der Anfrage an Mistral.';
      return res.status(response.status).json({ error: msg });
    }

    const rawText = data?.choices?.[0]?.message?.content;
    if (!rawText) {
      return res.status(500).json({ error: 'Keine Antwort vom Kurator erhalten.' });
    }

    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    return res.status(200).json(parsed);
  } catch (err) {
    if (err.name === 'AbortError') {
      return res.status(504).json({
        error: 'Zeitüberschreitung (18 Sek.): Der Server antwortet gerade zu langsam.'
      });
    }
    return res.status(500).json({
      error: 'Da ging kurz etwas schief beim Kuratieren. Versuch es einfach noch einmal.'
    });
  } finally {
    clearTimeout(timeout);
  }
};
