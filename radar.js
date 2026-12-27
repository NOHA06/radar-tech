// Radar Tech : veille quotidienne (Node 24, aucune dépendance)
//   node radar.js           → génère la page du jour
//   node radar.js --notify  → envoie la page du jour sur Telegram
//   node radar.js --check   → teste les sources sans rien écrire
const fs = require('fs');

const gnews = (q, en) => 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) +
    (en ? '&hl=en-US&gl=US&ceid=US:en' : '&hl=fr&gl=CI&ceid=CI:fr');

// jours = âge maximal des articles
const RUBRIQUES = [
    { titre: '🤖 Nouvelles IA', jours: 3, urls: [
        'https://huggingface.co/blog/feed.xml',
        'https://openai.com/news/rss.xml',
        'https://techcrunch.com/category/artificial-intelligence/feed/'] },
    { titre: '💡 Nouveaux outils', jours: 3, urls: ['https://www.producthunt.com/feed'] },
    { titre: '🇨🇮 Solutions en Côte d’Ivoire', jours: 14, urls: [
        gnews('(innovation OR application OR startup) (santé OR agriculture OR paiement OR éducation) "Côte d\'Ivoire" when:14d')] },
    { titre: '📍 Conférences à Abidjan', jours: 30, evenement: true, urls: [
        gnews('(conférence OR forum OR salon) (tech OR numérique OR "intelligence artificielle") Abidjan when:30d')] },
    { titre: '🌍 Conférences dans le monde', jours: 14, evenement: true, urls: [
        gnews('(tech OR AI) (conference OR summit) 2027 dates when:14d', true)] },
    { titre: '🇨🇳 Tech en Chine', jours: 3, urls: [
        'https://technode.com/feed/',
        'https://pandaily.com/feed/',
        'https://www.scmp.com/rss/36/feed'] },
    { titre: '🗞️ Reste du monde et Afrique', jours: 3, urls: [
        'https://www.theverge.com/rss/index.xml',
        'https://techcrunch.com/feed/',
        'https://techcabal.com/feed/'] }
];
const PAR_RUBRIQUE = 4;
const MAX_CARTES = 5;
const AGENT = { 'User-Agent': 'Mozilla/5.0 (RadarTech)' };

const jour = new Date().toISOString().slice(0, 10); // UTC = heure d'Abidjan
const archive = `archives/${jour}.md`;

const decoder = s => s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const texte = s => decoder(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const balise = (bloc, nom) =>
    bloc.match(new RegExp(`<${nom}(?:\\s[^>]*)?>([\\s\\S]*?)</${nom}>`))?.[1] || '';

function lireFlux(xml) {
    return (xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) || []).map(b => {
        const lien = texte(balise(b, 'link')) ||
            decoder(b.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/)?.[1] ||
                    b.match(/<link[^>]*href="([^"]+)"/)?.[1] || '');
        const brut = decoder(b);
        const image = brut.match(/<(?:media:content|media:thumbnail|enclosure)[^>]*url="([^"]+\.(?:jpe?g|png|webp)[^"]*)"/i)?.[1]
            || brut.match(/<img[^>]*src="(https:[^"]+)"/i)?.[1] || '';
        return {
            titre: texte(balise(b, 'title')),
            lien,
            image,
            resume: texte(balise(b, 'description') || balise(b, 'summary') || balise(b, 'content')),
            date: new Date(texte(balise(b, 'pubDate') || balise(b, 'published') || balise(b, 'updated')))
        };
    }).filter(a => a.titre && /^https?:\/\//.test(a.lien));
}

async function telecharger(url) {
    const r = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
}

// Dates écrites dans le texte (« 12 mars 2027 », « March 12, 2027 »)
const MOIS = ['janv|jan', 'f[ée]vr|feb', 'mar[sc]', 'avr|apr', 'mai|may', 'juin|june', 'juil|july',
    'ao[ûu]t|aug', 'sep', 'oct', 'nov', 'd[ée]c'];
function datesCitees(s) {
    const trouvees = [];
    MOIS.forEach((m, i) => {
        const re = new RegExp(`(?:(\\d{1,2})(?:er)?\\s+(?:${m})[a-zé]*\\.?|\\b(?:${m})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?)\\s+(20\\d\\d)`, 'gi');
        for (const x of s.matchAll(re)) {
            trouvees.push(`${x[3]}-${String(i + 1).padStart(2, '0')}-${(x[1] || x[2]).padStart(2, '0')}`);
        }
    });
    return trouvees.sort();
}

async function imageDeLaPage(url) {
    if (url.includes('news.google.com')) return '';
    try {
        const html = await telecharger(url);
        const meta = html.match(/<meta[^>]*property="og:image"[^>]*>/i)?.[0] || '';
        return decoder(meta.match(/content="(https:[^"]+)"/i)?.[1] || '');
    } catch { return ''; }
}

async function collecter(rubrique, vus) {
    const listes = await Promise.all(rubrique.urls.map(async url => {
        try {
            const articles = lireFlux(await telecharger(url));
            console.log(`${articles.length ? '✅' : '⚠️'} ${articles.length} articles : ${url}`);
            return articles
                .filter(a => Date.now() - a.date <= rubrique.jours * 864e5 && !vus[a.lien])
                .sort((a, b) => b.date - a.date);
        } catch (e) {
            console.log(`❌ ${e.message} : ${url}`);
            return [];
        }
    }));

    // Un article par source à tour de rôle, sans doublon
    const choisis = [];
    const titres = new Set();
    for (let i = 0; choisis.length < PAR_RUBRIQUE && listes.some(l => i < l.length); i++) {
        for (const a of listes.map(l => l[i]).filter(Boolean)) {
            const cle = a.titre.toLowerCase().replace(/\W/g, '');
            if (choisis.length >= PAR_RUBRIQUE || titres.has(cle)) continue;
            if (rubrique.evenement) {
                const dates = datesCitees(`${a.titre} ${a.resume}`);
                const futures = dates.filter(d => d >= jour);
                if (dates.length && !futures.length) continue; // événement passé
                a.quand = futures[0] ? `date citée : ${futures[0]}` : 'date à vérifier';
            }
            titres.add(cle);
            choisis.push(a);
        }
    }
    return choisis;
}

const md = s => s.replace(/[\[\]<>|]/g, ' ');
const lienMd = u => u.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');

async function generer(test) {
    if (!test && fs.existsSync(archive)) return console.log('Page du jour déjà publiée.');
    const vus = fs.existsSync('data/vus.json') ? JSON.parse(fs.readFileSync('data/vus.json', 'utf8')) : {};
    const sections = [];
    for (const r of RUBRIQUES) {
        const articles = await collecter(r, vus);
        for (const a of articles) {
            a.image ||= await imageDeLaPage(a.lien);
            vus[a.lien] = jour;
        }
        sections.push({ titre: r.titre, articles });
    }
    if (test) return;
    if (!sections.some(s => s.articles.length)) throw new Error('Aucun article : voir les messages ci-dessus.');

    const page = `# 📡 Radar Tech du ${jour}\n\n` + sections.map(s => `## ${s.titre}\n\n` +
        (s.articles.map(a => `### [${md(a.titre)}](${lienMd(a.lien)})\n` +
            (a.quand ? `_${a.quand}_\n\n` : '') +
            (a.image ? `<img src="${a.image.replace(/"/g, '%22')}" width="420" alt="">\n\n` : '') +
            (a.resume && !a.lien.includes('news.google.com') ? `${md(a.resume.slice(0, 220))}…\n` : '')
        ).join('\n') || '_Rien de nouveau aujourd’hui._\n')).join('\n');

    // On oublie les liens de plus de 60 jours
    const limite = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
    for (const [lien, d] of Object.entries(vus)) if (d < limite) delete vus[lien];

    fs.mkdirSync('archives', { recursive: true });
    fs.mkdirSync('data', { recursive: true });
    fs.writeFileSync(archive, page);
    fs.writeFileSync('README.md', page);
    fs.writeFileSync('data/vus.json', JSON.stringify(vus, null, 1));
    fs.writeFileSync('out.json', JSON.stringify(sections));
}

const html = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function notifier() {
    const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, GITHUB_REPOSITORY: depot } = process.env;
    const token = (TELEGRAM_BOT_TOKEN || '').trim();
    let chat = (TELEGRAM_CHAT_ID || '').trim();
    if (!token) throw new Error('Secret TELEGRAM_BOT_TOKEN absent.');

    // Si le numéro est faux ou absent, on le retrouve dans les messages reçus par le bot
    const api = async (methode, corps) => (await fetch(`https://api.telegram.org/bot${token}/${methode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corps),
        signal: AbortSignal.timeout(15000)
    })).json();
    if (!chat || !(await api('getChat', { chat_id: chat })).ok) {
        const recus = await api('getUpdates', {});
        if (!recus.ok) throw new Error(`Token refusé par Telegram : ${recus.description}`);
        chat = recus.result.filter(u => u.message?.chat.type === 'private').pop()?.message.chat.id;
        if (!chat) throw new Error('Envoie « salut » à ton bot dans Telegram, puis relance.');
        console.log('Numéro retrouvé grâce à ton message au bot.');
    }

    // Page déjà publiée : on la relit pour l'envoyer quand même
    let donnees = [];
    if (fs.existsSync('out.json')) {
        donnees = JSON.parse(fs.readFileSync('out.json', 'utf8'));
    } else if (fs.existsSync(archive)) {
        donnees = fs.readFileSync(archive, 'utf8').split(/^## /m).slice(1).map(bloc => ({
            titre: bloc.split('\n')[0],
            articles: bloc.split(/^### /m).slice(1).map(a => ({
                titre: a.match(/^\[(.*)\]\(/)?.[1] || '',
                lien: a.match(/\]\((\S+)\)/)?.[1] || '',
                image: a.match(/<img src="([^"]+)"/)?.[1] || ''
            }))
        }));
    }
    const sections = donnees.filter(s => s.articles.length);
    if (!sections.length) return console.log('Rien à envoyer.');

    const envoyer = async (methode, corps) => {
        const r = await fetch(`https://api.telegram.org/bot${token}/${methode}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chat, parse_mode: 'HTML', ...corps }),
            signal: AbortSignal.timeout(15000)
        });
        if (!r.ok) console.log(`Telegram ${r.status} : ${await r.text()}`);
        else console.log(`Envoyé (${methode})`);
        return r.ok;
    };
    const lien = a => `<a href="${html(a.lien)}">${html(a.titre.slice(0, 150))}</a>`;

    const resume = `📡 <b>Radar Tech du ${jour}</b>\n\n` +
        sections.map(s => `<b>${s.titre}</b>\n• ${lien(s.articles[0])}`).join('\n\n') +
        (depot ? `\n\n<a href="https://github.com/${depot}/blob/HEAD/${archive}">Voir la page complète</a>` : '');
    if (!await envoyer('sendMessage', { text: resume, link_preview_options: { is_disabled: true } })) {
        throw new Error('Envoi Telegram impossible.');
    }

    // Cartes avec image, à partir du 2e article pour ne pas répéter le résumé si possible
    const cartes = sections.map(s => s.articles.slice(1).find(a => a.image) || s.articles.find(a => a.image))
        .filter(Boolean).slice(0, MAX_CARTES);
    for (const a of cartes) await envoyer('sendPhoto', { photo: a.image, caption: lien(a) });
}

const action = process.argv.includes('--notify') ? notifier() : generer(process.argv.includes('--check'));
action.catch(e => { console.error(e.message); process.exit(1); });
