// -----------------------------------------------------------------------------
// The texts shown in Gladys, in English and French.
// -----------------------------------------------------------------------------

export const FEATURE_NAMES = Object.freeze({
  state: { en: 'Mirror state', fr: 'État du miroir' },
  screen: { en: 'Screen', fr: 'Écran' },
  brightness: { en: 'Brightness (%)', fr: 'Luminosité (%)' },
  presence: { en: 'User presence', fr: 'Présence' },
  module: { en: 'Module', fr: 'Module' },
});

/** The value of the text feature "Mirror state". */
export const STATE_TEXTS = Object.freeze({
  ok: { en: 'Connected', fr: 'Connecté' },
  page_closed: { en: 'Page not open', fr: 'Page non ouverte' },
  refused: { en: 'Access refused', fr: 'Accès refusé' },
  no_remote: { en: 'MMM-Remote-Control missing', fr: 'MMM-Remote-Control absent' },
  unreachable: { en: 'Unreachable', fr: 'Injoignable' },
  error: { en: 'Error', fr: 'Erreur' },
});

/** Why the mirror cannot be read or commanded. */
const REASONS = {
  config_unread: {
    en: 'the configuration is not read yet',
    fr: "la configuration n'est pas encore lue",
  },
  no_address: {
    en: 'type the address of the mirror in the configuration (it needs the third-party module MMM-Remote-Control)',
    fr: "saisissez l'adresse du miroir dans la configuration (il lui faut le module tiers MMM-Remote-Control)",
  },
  bad_address: {
    en: 'the address of the mirror is not valid (examples: 192.168.1.50 or http://192.168.1.50:8080)',
    fr: "l'adresse du miroir n'est pas valable (exemples : 192.168.1.50 ou http://192.168.1.50:8080)",
  },
  bad_key: {
    en: 'the API key holds a space or a character MMM-Remote-Control cannot receive',
    fr: "la clé d'API contient une espace ou un caractère que MMM-Remote-Control ne peut pas recevoir",
  },
  key_refused: {
    en: 'MMM-Remote-Control refused the API key: type the right one, or use "Test the connection"',
    fr: "MMM-Remote-Control a refusé la clé d'API : saisissez la bonne, ou utilisez « Tester la connexion »",
  },
  key_needed: {
    en: 'MMM-Remote-Control asks for an API key: type the "apiKey" of its configuration',
    fr: "MMM-Remote-Control demande une clé d'API : saisissez la valeur « apiKey » de sa configuration",
  },
  not_allowed: {
    en: 'the mirror refuses the address of Gladys: add it to "ipWhitelist" in its config.js',
    fr: "le miroir refuse l'adresse de Gladys : ajoutez-la à « ipWhitelist » dans son config.js",
  },
  no_remote: {
    en: 'the third-party module MMM-Remote-Control does not answer at this address: install it on the mirror',
    fr: 'le module tiers MMM-Remote-Control ne répond pas à cette adresse : installez-le sur le miroir',
  },
  page_closed: {
    en: 'the page of the mirror is not open (MagicMirror² runs, its screen page does not answer)',
    fr: "la page du miroir n'est pas ouverte (MagicMirror² tourne, sa page d'affichage ne répond pas)",
  },
  redirect: {
    en: 'the address redirects elsewhere (not followed): type the final address',
    fr: "l'adresse redirige ailleurs (redirection non suivie) : saisissez l'adresse finale",
  },
  http: { en: 'the mirror answered with an error', fr: 'le miroir a répondu par une erreur' },
  rejected: {
    en: 'the mirror answered that it could not do it',
    fr: "le miroir a répondu qu'il n'a pas pu le faire",
  },
  bad_answer: {
    en: 'the answer is not the one of MMM-Remote-Control',
    fr: "la réponse n'est pas celle de MMM-Remote-Control",
  },
  too_large: { en: 'the answer is too large', fr: 'la réponse est trop volumineuse' },
  unreachable: {
    en: 'the mirror does not answer at this address',
    fr: 'le miroir ne répond pas à cette adresse',
  },
  timeout: {
    en: 'the mirror, or its page, did not answer in time',
    fr: "le miroir, ou sa page, n'a pas répondu à temps",
  },
  certificate: {
    en: 'the certificate of the mirror is not valid',
    fr: "le certificat du miroir n'est pas valable",
  },
  route: { en: 'request not allowed', fr: 'requête non autorisée' },
  aborted: { en: 'stopped', fr: 'arrêté' },
  // Commands and messages only.
  busy: { en: 'too many commands are waiting', fr: 'trop de commandes attendent' },
  config_changed: {
    en: 'the configuration changed meanwhile',
    fr: 'la configuration a changé entre-temps',
  },
  module_gone: {
    en: 'this module is no longer on the mirror',
    fr: "ce module n'est plus sur le miroir",
  },
  no_alert: {
    en: 'the module "alert" of MagicMirror² is not in its configuration',
    fr: "le module « alert » de MagicMirror² n'est pas dans sa configuration",
  },
  empty: { en: 'the message is empty', fr: 'le message est vide' },
  bad_value: { en: 'value not valid', fr: 'valeur non valable' },
  unknown_feature: { en: 'unknown feature', fr: 'fonctionnalité inconnue' },
};

const both = (build) => ({ en: build('en'), fr: build('fr') });
export const reasonText = (kind, status) => {
  const reason = REASONS[kind] ?? REASONS.http;
  return both((l) => (status && kind === 'http' ? `${reason[l]} (HTTP ${status})` : reason[l]));
};
const upper = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const sentence = (text) => `${upper(text)}.`;

export const T = {
  waiting: { en: 'First reading of the mirror...', fr: 'Première lecture du miroir...' },
  failure: (kind, status) => {
    const reason = reasonText(kind, status);
    return both((l) => sentence(reason[l]));
  },
  ready: (count, screenFails) => ({
    en: `Connected through MMM-Remote-Control: ${count} module(s) on the mirror.${
      screenFails ? ' The screen state cannot be read (screen command of MMM-Remote-Control).' : ''
    }`,
    fr: `Connecté par MMM-Remote-Control : ${count} module(s) sur le miroir.${
      screenFails
        ? " L'état de l'écran ne peut pas être lu (commande d'écran de MMM-Remote-Control)."
        : ''
    }`,
  }),
  /** `outcome`: not_sent, unconfirmed, refused (answered with a failure), unchanged. */
  command: (outcome, kind, status) => {
    const reason = reasonText(kind ?? 'http', status);
    return {
      not_sent: both((l) =>
        l === 'en' ? `Nothing sent: ${reason.en}.` : `Rien envoyé : ${reason.fr}.`,
      ),
      unconfirmed: both((l) =>
        l === 'en'
          ? `Sent, without confirmation: ${reason.en}.`
          : `Envoyé, sans confirmation : ${reason.fr}.`,
      ),
      refused: both((l) => (l === 'en' ? `Sent, but ${reason.en}.` : `Envoyé, mais ${reason.fr}.`)),
      unchanged: {
        en: 'The mirror accepted the command, but its state read back did not change (another module may keep it that way).',
        fr: "Le miroir a accepté la commande, mais son état relu n'a pas changé (un autre module le maintient peut-être ainsi).",
      },
    }[outcome];
  },
};
