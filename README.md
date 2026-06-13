# NDYTV — Serveur d'audiences live (déploiement)

Petit serveur qui donne les **vraies vues live** des tournois (Twitch + YouTube),
en découvrant tout seul les chaînes via **start.gg**. Le site lit son endpoint.

> Node 18+. Aucune clé dans le code : tout en variables d'environnement.

---

## 1. Tes clés (variables d'environnement)
| Variable | Obligatoire | Où l'obtenir |
|---|---|---|
| `TWITCH_CLIENT_ID` | ✅ | dev.twitch.tv/console/apps |
| `TWITCH_CLIENT_SECRET` | ✅ | idem (bouton "New Secret") |
| `STARTGG_TOKEN` | ✅ | start.gg → Developer Settings |
| `YOUTUBE_API_KEY` | ⬜ (optionnel) | console.cloud.google.com (YouTube Data API v3) |

---

## 2. Déployer en 10 min (gratuit) — Render

1. Mets ce dossier `server/` dans un repo GitHub (ou utilise "Deploy from local").
2. Va sur **https://render.com** → New → **Web Service**.
3. Connecte le repo. Render détecte Node.
   - **Build command** : `npm install`
   - **Start command** : `npm start`
4. Onglet **Environment** → ajoute tes variables (TWITCH_CLIENT_ID, etc.).
5. **Create Web Service**. Render te donne une URL type
   `https://ndytv-audience.onrender.com`.
6. Teste : ouvre `https://...onrender.com/api/audience/2073050`
   (mets un vrai id d'event start.gg) → tu dois voir un JSON avec `now`, `peak`…

> Railway / Fly.io / Cowork : même principe (npm install + npm start + variables d'env).

---

## 3. Tester en local (optionnel)
```bash
cd server
npm install
TWITCH_CLIENT_ID=xxx TWITCH_CLIENT_SECRET=yyy STARTGG_TOKEN=zzz npm start
# puis ouvrir http://localhost:3000/api/audience/<eventId>
```

---

## 4. Brancher le site dessus
Dans `ndy-live.jsx` (et la fiche tournoi), remplace l'appel à `tourViewers(t)`
par un fetch de ton serveur, avec fallback sur la démo :
```js
async function realViewers(eventId) {
  try {
    const r = await fetch(`https://TON-SERVEUR/api/audience/${eventId}`);
    if (r.ok) return await r.json();          // { now, peak, hours, ... }
  } catch (e) {}
  return null; // -> on retombe sur tourViewers (démo)
}
```
Stocke le résultat dans un state React et affiche `.now / .peak / .hours`.
Dis-moi l'URL de ton serveur déployé et **je fais ce branchement côté site pour toi**.

---

## ⚠️ Sécurité
- Les clés vivent **uniquement** dans les variables d'env de l'hébergeur.
- Ne les mets **jamais** dans le HTML ni dans un repo public.
- Le site ne parle qu'à **ton** endpoint `/api/audience/...` (pas directement à Twitch).
