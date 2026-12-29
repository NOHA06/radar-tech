// Radar Event : événements tech à Abidjan et en Côte d'Ivoire (Node 24, aucune dépendance)
const fs = require('fs');

// Sites officiels surveillés : tu peux en ajouter
const SITES = [
    'https://siade.ci/',
    'https://abidjanaisesintech.ci/evenements',
    'https://www.ivoiretechforum.com/index.html',
    'https://kacelconsultingci.com/forum-intech.php'
];
const RECHERCHE = 'https://news.google.com/rss/search?hl=fr&gl=CI&ceid=CI:fr&q=' + encodeURIComponent(
    '(hackathon OR conférence OR forum OR salon OR atelier) (tech OR numérique OR IA OR cybersécurité) (Abidjan OR "Côte d\'Ivoire") when:7d');
const EVT = /hackathon|conf[ée]rence|forum|salon|atelier|sommet|meetup|bootcamp|brainstorming|tech days/i;
const TECH = /tech|num[ée]rique|digital|\bIA\b|intelligence artificielle|cyber|informatique|donn[ée]es|start-?up|innovation|hackathon|fintech/i;
const CI = /abidjan|c[ôo]te d.ivoire|ivoirien|yamoussoukro|bouak[ée]|san[- ]pedro/i;

const aujourdhui = new Date().toISOString().slice(0, 10);
const VUS = 'data/events-vus.json';
const vus = fs.existsSync(VUS) ? JSON.parse(fs.readFileSync(VUS, 'utf8')) : {};
const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
let prive = (process.env.TELEGRAM_CHAT_ID || '').trim();
const canal = (process.env.EVENT_CHANNEL_ID || '').trim();

const html = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decoder = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&#x27;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const telecharger = async url => {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (RadarEvent)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
};
const api = async (methode, corps) => (await fetch(`https://api.telegram.org/bot${token}/${methode}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corps), signal: AbortSignal.timeout(15000)
})).json();

async function envoyer(chat, texte, lien, bouton, image) {
    const commun = { chat_id: chat, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: bouton, url: lien }]] } };
    if (image) {
        const r = await api('sendPhoto', { ...commun, photo: image, caption: texte });
        if (r.ok) return true;
    }
    const r = await api('sendMessage', { ...commun, text: texte });
    if (!r.ok) console.log(`Telegram : ${r.description}`);
    return r.ok;
}

async function affiche(e) {
    if (e.image) return e.image;
    try {
        const meta = (await telecharger(e.lien)).match(/<meta[^>]*property="og:image"[^>]*>/i)?.[0] || '';
        return meta.match(/content="(https:[^"]+)"/i)?.[1] || '';
    } catch { return ''; }
}

// 1. Événements vérifiés (events.json) : publication puis rappel 3 jours avant
async function publier() {
    for (const e of JSON.parse(fs.readFileSync('events.json', 'utf8'))) {
        if ((e.fin || e.debut) < aujourdhui) continue;
        const jours = (new Date(e.debut) - new Date(aujourdhui)) / 864e5;
        const rappel = !e.date_texte && jours >= 0 && jours <= 3;
        const cle = `${canal || 'prive'}|${e.lien}|${e.debut}${rappel ? '|rappel' : ''}`;
        if (vus[cle]) continue;
        const date = e.date_texte || new Date(e.debut).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) +
            (e.fin && e.fin !== e.debut ? ' (plusieurs jours)' : '');
        const texte = `${rappel ? '⏰ <b>C’EST BIENTÔT</b>\n' : ''}<b>${html(e.titre)}</b>\n\n📅 ${html(date)}\n📍 ${html(e.lieu)}\n🎟️ ${html(e.prix || 'Prix à vérifier')}`;
        if (await envoyer(canal || prive, texte, e.lien, 'Infos et inscription', await affiche(e))) {
            vus[cle] = aujourdhui;
            console.log(`Publié : ${e.titre}`);
        }
    }
}

// Au moins 2 publications par jour : on complète en remettant en avant les événements à venir
async function completer() {
    const cible = canal || prive;
    const faites = Object.entries(vus).filter(([cle, d]) => cle.startsWith(`${canal || 'prive'}|`) && d === aujourdhui).length;
    const dernier = e => vus[`vu|${e.lien}`] || '';
    const choix = JSON.parse(fs.readFileSync('events.json', 'utf8'))
        .filter(e => (e.fin || e.debut) >= aujourdhui && dernier(e) !== aujourdhui
            && vus[`${canal || 'prive'}|${e.lien}|${e.debut}`] !== aujourdhui)
        .sort((a, b) => dernier(a).localeCompare(dernier(b)) || a.debut.localeCompare(b.debut))
        .slice(0, Math.max(0, 2 - faites));
    for (const e of choix) {
        const date = e.date_texte || new Date(e.debut).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
        const texte = `👀 <b>À NE PAS RATER</b>\n<b>${html(e.titre)}</b>\n\n📅 ${html(date)}\n📍 ${html(e.lieu)}`;
        if (await envoyer(cible, texte, e.lien, 'Infos et inscription', await affiche(e))) {
            vus[`vu|${e.lien}`] = aujourdhui;
            console.log(`Remis en avant : ${e.titre}`);
        }
    }
}

// Agendas en ligne : le bot lit les fiches d'événements et publie seul, avec l'affiche
const AGENDAS = ['https://www.eventbrite.ca/d/ivory-coast/events/', 'https://eventhub.ci/'];

function fiches(n, liste = []) {
    if (Array.isArray(n)) n.forEach(x => fiches(x, liste));
    else if (n && typeof n === 'object') {
        if (n.startDate && n.name && n.url) liste.push(n);
        Object.values(n).forEach(x => fiches(x, liste));
    }
    return liste;
}

async function agendas() {
    const connus = JSON.parse(fs.readFileSync('events.json', 'utf8')).map(e => e.lien.split('?')[0]);
    for (const agenda of AGENDAS) {
        try {
            const blocs = [...(await telecharger(agenda)).matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)];
            const liste = blocs.flatMap(b => { try { return fiches(JSON.parse(b[1])); } catch { return []; } });
            let publies = 0;
            for (const f of liste) {
                const lien = new URL(f.url, agenda).href.split('?')[0];
                const titre = decoder(f.name);
                const lieu = decoder([f.location?.name, f.location?.address?.addressLocality, f.location?.address?.addressCountry]
                    .filter(x => typeof x === 'string').join(', '));
                const cle = `${canal || 'prive'}|${lien}`;
                const image = [f.image].flat()[0];
                if (publies >= 5 || vus[cle] || connus.includes(lien)) continue;
                if (String(f.endDate || f.startDate).slice(0, 10) < aujourdhui) continue;
                if (!TECH.test(`${titre} ${f.description || ''}`) || !(CI.test(lieu) || /\bCI\b/.test(lieu))) continue;
                const date = new Date(f.startDate).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
                const texte = `<b>${html(titre)}</b>\n\n📅 ${date}\n📍 ${html(lieu)}\n\nSource : ${new URL(lien).hostname.replace('www.', '')}`;
                if (await envoyer(canal || prive, texte, lien, 'Infos et inscription', image?.url || image || await affiche({ lien }))) {
                    vus[cle] = aujourdhui;
                    publies++;
                }
            }
            console.log(`✅ ${liste.length} fiche(s), ${publies} publiée(s) : ${agenda}`);
        } catch (e) { console.log(`❌ ${e.message} : ${agenda}`); }
    }
}

// 2. Nouvelles dates sur les sites officiels : signalées à toi seule
const MOIS = 'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|january|february|march|april|may|june|july|august|september|october|november|december';
const SUITE = '(?:\\s*(?:,|&|et|au|-|–)\\s*\\d{1,2}(?!\\d))*';
const DATE = new RegExp(`(?:\\d{1,2}(?:er)?${SUITE}\\s+(?:${MOIS})|(?:${MOIS})(?:\\s+\\d{1,2}${SUITE},?)?)\\s+20\\d\\d`, 'gi');
const numeroMois = m => MOIS.split('|').indexOf(m.toLowerCase()) % 12 + 1;

async function surveiller() {
    for (const site of SITES) {
        try {
            const page = decoder((await telecharger(site)).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '));
            const dates = [...new Set((page.match(DATE) || []).map(d => d.replace(/\s+/g, ' ')))].filter(d => {
                const mois = d.match(new RegExp(MOIS, 'i'))[0];
                return `${d.slice(-4)}-${String(numeroMois(mois)).padStart(2, '0')}` >= aujourdhui.slice(0, 7);
            });
            console.log(`✅ ${dates.length} date(s) à venir : ${site}`);
            const neuves = dates.filter(d => !vus[`${site}|${d}`]);
            if (neuves.length && await envoyer(prive, `🔎 <b>Dates repérées</b>\n${html(neuves.slice(0, 6).join('\n'))}\n\nVérifie, puis ajoute l’événement dans events.json.`, site, 'Voir le site')) {
                neuves.forEach(d => vus[`${site}|${d}`] = aujourdhui);
            }
        } catch (e) { console.log(`❌ ${e.message} : ${site}`); }
    }
}

// 3. Actualités : des pistes à vérifier, pour toi seule
async function chercher() {
    try {
        let envoyes = 0;
        for (const bloc of (await telecharger(RECHERCHE)).match(/<item>[\s\S]*?<\/item>/g) || []) {
            const titre = decoder(bloc.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
            const lien = decoder(bloc.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '');
            if (envoyes >= 5 || !lien || vus[lien] || ![EVT, TECH, CI].every(f => f.test(titre))) continue;
            if (await envoyer(prive, `🕵🏾‍♀️ <b>Piste à vérifier</b>\n${html(titre)}`, lien, 'Lire')) {
                vus[lien] = aujourdhui;
                envoyes++;
            }
        }
        console.log(`✅ ${envoyes} piste(s)`);
    } catch (e) { console.log(`❌ ${e.message} : actualités`); }
}

// 4. Boîte à flyers : tu envoies au bot une image avec sa légende, il la publie dans le canal
async function flyers() {
    const moi = (process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!canal) return console.log('EVENT_CHANNEL_ID absent : boîte à flyers inactive.');
    const recus = (await api('getUpdates', {})).result || [];
    for (const { message: m } of recus) {
        // Sécurité : seul ton compte peut publier
        if (!m?.photo || String(m.chat.id) !== moi) continue;
        let reponse = 'Ajoute une légende (titre, date, lieu, lien) et renvoie l’image.';
        if (m.caption) {
            const r = await api('sendPhoto', { chat_id: canal, photo: m.photo.at(-1).file_id, caption: m.caption });
            reponse = r.ok ? '✅ Flyer publié dans le canal' : `Échec : ${r.description}`;
        }
        console.log(reponse);
        await api('sendMessage', { chat_id: moi, text: reponse });
    }
    if (recus.length) await api('getUpdates', { offset: recus.at(-1).update_id + 1 });
}

(async () => {
    if (!token) throw new Error('Secret TELEGRAM_BOT_TOKEN absent.');
    if (!prive || !(await api('getChat', { chat_id: prive })).ok) {
        const recus = await api('getUpdates', {});
        prive = recus.result?.filter(u => u.message?.chat.type === 'private').pop()?.message.chat.id;
        if (!prive) throw new Error('Envoie « salut » à ton bot, puis relance.');
    }
    await flyers();
    if (process.env.MODE === 'flyers') return;
    await publier();
    await agendas();
    await completer();
    await surveiller();
    await chercher();
    fs.mkdirSync('data', { recursive: true });
    fs.writeFileSync(VUS, JSON.stringify(vus, null, 1));
})().catch(e => { console.error(e.message); process.exit(1); });
