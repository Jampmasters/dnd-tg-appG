const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || __dirname;
const DB_PATH = path.join(DATA_DIR, 'data.json');

function load() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify({ campaigns: {} }, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
}

function save(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function emptyCharacter(name) {
  return {
    name: name || 'Новый персонаж',
    class: '', level: 1, race: '', background: '', alignment: '',
    experience: 0,
    stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    proficiencyBonus: 2,
    savingThrows: { str: false, dex: false, con: false, int: false, wis: false, cha: false },
    skills: {
      acrobatics: false, animalHandling: false, arcana: false, athletics: false,
      deception: false, history: false, insight: false, intimidation: false,
      investigation: false, medicine: false, nature: false, perception: false,
      performance: false, persuasion: false, religion: false, sleightOfHand: false,
      stealth: false, survival: false
    },
    skillProficiencyLimit: 0, // 0 = без ограничения; ставится вручную по правилам класса/предыстории
    ac: 10, initiative: 0, speed: 30,
    hp: { max: 10, current: 10, temp: 0 },
    hitDice: '1d8',
    deathSaves: { success: 0, fail: 0 },
    attacks: '',
    equipment: '',
    currency: { cp: 0, sp: 0, gp: 0, pp: 0 },
    featuresTraits: [], // список умений/особенностей, каждое отдельной строкой с возможностью добавить/удалить
    proficienciesLanguages: '',
    spellcasting: {
      ability: '', saveDC: '', attackBonus: '',
      slots: [], // [{ level, total, used }] — ячейки заклинаний по уровням, добавляются/удаляются кнопкой
      spells: ''
    },
    personalityTraits: '', ideals: '', bonds: '', flaws: ''
  };
}

// Приводит персонажей, созданных до этого обновления, к новому формату данных
function migrateSheet(sheet) {
  if (typeof sheet.featuresTraits === 'string') {
    sheet.featuresTraits = sheet.featuresTraits ? [sheet.featuresTraits] : [];
  }
  if (!sheet.spellcasting || typeof sheet.spellcasting !== 'object') {
    sheet.spellcasting = { ability: '', saveDC: '', attackBonus: '', slots: [], spells: '' };
  }
  if (!Array.isArray(sheet.spellcasting.slots)) {
    sheet.spellcasting.slots = [];
  }
  if (typeof sheet.skillProficiencyLimit !== 'number') {
    sheet.skillProficiencyLimit = 0;
  }
  if (!sheet.currency || typeof sheet.currency !== 'object') {
    sheet.currency = { cp: 0, sp: 0, gp: 0, pp: 0 };
  }
  if ('ep' in sheet.currency) {
    delete sheet.currency.ep;
  }
  return sheet;
}

function createCampaign(dmId, name) {
  const data = load();
  let code;
  do { code = genCode(); } while (data.campaigns[code]);
  data.campaigns[code] = { code, name, dmId, characters: {} };
  save(data);
  return data.campaigns[code];
}

function joinCampaign(code, userId, displayName) {
  const data = load();
  const campaign = data.campaigns[code];
  if (!campaign) return null;
  if (!campaign.characters[userId]) {
    campaign.characters[userId] = emptyCharacter(displayName);
  } else {
    migrateSheet(campaign.characters[userId]);
  }
  save(data);
  return campaign;
}

function getCampaign(code) {
  const data = load();
  const campaign = data.campaigns[code];
  if (!campaign) return null;
  Object.values(campaign.characters).forEach(migrateSheet);
  return campaign;
}

function updateCharacterField(code, userId, fieldPath, value) {
  const data = load();
  const campaign = data.campaigns[code];
  if (!campaign || !campaign.characters[userId]) return null;
  migrateSheet(campaign.characters[userId]);

  const keys = fieldPath.split('.');
  let obj = campaign.characters[userId];
  for (let i = 0; i < keys.length - 1; i++) {
    if (typeof obj[keys[i]] !== 'object' || obj[keys[i]] === null) obj[keys[i]] = {};
    obj = obj[keys[i]];
  }
  obj[keys[keys.length - 1]] = value;

  save(data);
  return campaign.characters[userId];
}

module.exports = { createCampaign, joinCampaign, getCampaign, updateCharacterField, emptyCharacter, migrateSheet };
