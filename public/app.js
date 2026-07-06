const tg = window.Telegram.WebApp;
tg.ready();
tg.expand();

const params = new URLSearchParams(window.location.search);
const campaignCode = (params.get('campaign') || tg.initDataUnsafe?.start_param || '').toUpperCase();

const appEl = document.getElementById('app');
const socket = io();

let STATE = null; // { role, campaign, characters }
let currentUserId = null; // какой персонаж сейчас открыт на экране

function apiFetch(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Init-Data': tg.initData,
      ...(options.headers || {})
    }
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    return r.json();
  });
}

const SKILL_ABILITY = {
  acrobatics: 'dex', animalHandling: 'wis', arcana: 'int', athletics: 'str',
  deception: 'cha', history: 'int', insight: 'wis', intimidation: 'cha',
  investigation: 'int', medicine: 'wis', nature: 'int', perception: 'wis',
  performance: 'cha', persuasion: 'cha', religion: 'int', sleightOfHand: 'dex',
  stealth: 'dex', survival: 'wis'
};

function abilityMod(score) {
  return Math.floor((Number(score) - 10) / 2);
}
function fmtMod(n) {
  return (n >= 0 ? '+' : '') + n;
}
function countProficientSkills(sheet) {
  return Object.values(sheet.skills).filter(Boolean).length;
}

function totalInGold(currency) {
  return (currency.cp || 0) / 100 + (currency.sp || 0) / 10 + (currency.gp || 0) + (currency.pp || 0) * 10;
}
function fmtGold(n) {
  return (Math.round(n * 100) / 100).toString().replace('.', ',');
}

function skillLabel(key) {
  const map = {
    acrobatics: 'Акробатика', animalHandling: 'Уход за животными', arcana: 'Магия',
    athletics: 'Атлетика', deception: 'Обман', history: 'История', insight: 'Проницательность',
    intimidation: 'Запугивание', investigation: 'Расследование', medicine: 'Медицина',
    nature: 'Природа', perception: 'Восприятие', performance: 'Выступление',
    persuasion: 'Убеждение', religion: 'Религия', sleightOfHand: 'Ловкость рук',
    stealth: 'Скрытность', survival: 'Выживание'
  };
  return map[key] || key;
}

function statLabel(key) {
  return { str: 'СИЛ', dex: 'ЛОВ', con: 'ТЕЛ', int: 'ИНТ', wis: 'МДР', cha: 'ХАР' }[key] || key;
}

async function load() {
  if (!campaignCode) {
    appEl.innerHTML = `<div class="card">Не указан код кампании. Открой приложение по ссылке от своего бота (/newcampaign или /join).</div>`;
    return;
  }
  try {
    STATE = await apiFetch(`/api/state?campaign=${campaignCode}`);
  } catch (e) {
    appEl.innerHTML = `<div class="card">Ошибка: ${e.message}</div>`;
    return;
  }

  socket.emit('join-room', { campaign: campaignCode });

  if (STATE.role === 'dm') {
    renderDmList();
  } else {
    currentUserId = String(STATE.characters[0].userId);
    renderSheet(STATE.characters[0].userId, STATE.characters[0].sheet, true);
  }
}

function renderDmList() {
  currentUserId = null;
  const items = STATE.characters.map(({ userId, sheet }) => `
    <div class="char-card" data-user="${userId}">
      <div class="name">${sheet.name || 'Без имени'}</div>
      <div class="sub">${sheet.class || '—'} · уровень ${sheet.level} · HP ${sheet.hp.current}/${sheet.hp.max}</div>
    </div>
  `).join('');

  appEl.innerHTML = `
    <h1>🛡 ${STATE.campaign.name} — панель Мастера</h1>
    ${items || '<div class="card">Пока никто не присоединился к кампании.</div>'}
  `;

  appEl.querySelectorAll('.char-card').forEach((el) => {
    el.addEventListener('click', () => {
      const userId = el.dataset.user;
      const found = STATE.characters.find((c) => String(c.userId) === String(userId));
      currentUserId = String(userId);
      renderSheet(userId, found.sheet, true, true);
    });
  });
}

function renderSheet(userId, sheet, canEdit, showBack = false) {
  currentUserId = String(userId);

  const skillsHtml = Object.keys(sheet.skills).map((key) => {
    const mod = abilityMod(sheet.stats[SKILL_ABILITY[key]]) + (sheet.skills[key] ? Number(sheet.proficiencyBonus || 0) : 0);
    return `
    <div class="checkline">
      <input type="checkbox" class="skill-check" data-skill="${key}" ${sheet.skills[key] ? 'checked' : ''}>
      <span>${skillLabel(key)} <span class="hint">(${statLabel(SKILL_ABILITY[key])})</span></span>
      <span class="mod" data-mod="skills.${key}">${fmtMod(mod)}</span>
    </div>`;
  }).join('');

  const savesHtml = Object.keys(sheet.savingThrows).map((key) => {
    const mod = abilityMod(sheet.stats[key]) + (sheet.savingThrows[key] ? Number(sheet.proficiencyBonus || 0) : 0);
    return `
    <div class="checkline">
      <input type="checkbox" class="save-check" data-save="${key}" ${sheet.savingThrows[key] ? 'checked' : ''}>
      <span>Спасбросок ${statLabel(key)}</span>
      <span class="mod" data-mod="saves.${key}">${fmtMod(mod)}</span>
    </div>`;
  }).join('');

  const statsHtml = Object.keys(sheet.stats).map((key) => `
    <div class="stat-box">
      <label>${statLabel(key)}</label>
      <input type="number" class="stat-input" data-stat="${key}" value="${sheet.stats[key]}">
      <div class="mod" data-mod="stats.${key}">${fmtMod(abilityMod(sheet.stats[key]))}</div>
    </div>
  `).join('');

  const proficientCount = countProficientSkills(sheet);
  const limit = Number(sheet.skillProficiencyLimit || 0);

  const slotsHtml = sheet.spellcasting.slots.map((slot, idx) => {
    const bubbles = Array.from({ length: Math.max(0, slot.total) }).map((_, i) => `
      <span class="bubble ${i < slot.used ? 'filled' : ''}" data-slot-idx="${idx}" data-bubble-idx="${i}"></span>
    `).join('');
    return `
    <div class="slot-row" data-idx="${idx}">
      <div class="slot-header">
        <span class="slot-label">Уровень</span>
        <input type="number" min="0" max="9" class="slot-level" data-idx="${idx}" value="${slot.level}">
        <span class="slot-label">Всего ячеек</span>
        <input type="number" min="0" max="20" class="slot-total" data-idx="${idx}" value="${slot.total}">
        <button class="remove-btn" data-remove-slot="${idx}">✕</button>
      </div>
      <div class="bubbles">${bubbles || '<span class=\"hint\">нет ячеек</span>'}</div>
    </div>`;
  }).join('');

  const featuresHtml = sheet.featuresTraits.map((text, idx) => `
    <div class="list-item">
      <textarea class="feature-text" data-idx="${idx}">${escapeHtml(text)}</textarea>
      <button class="remove-btn" data-remove-feature="${idx}">✕</button>
    </div>
  `).join('');

  appEl.innerHTML = `
    ${showBack ? `<button class="back-btn" id="backBtn">← Все персонажи</button>` : ''}
    <h1>${sheet.name || 'Персонаж'} <span class="saved-badge" id="savedBadge">сохранено</span></h1>

    <div class="card">
      <div class="grid2">
        <div class="field"><label>Имя</label><input type="text" data-field="name" value="${escapeAttr(sheet.name)}"></div>
        <div class="field"><label>Класс</label><input type="text" data-field="class" value="${escapeAttr(sheet.class)}"></div>
        <div class="field"><label>Раса</label><input type="text" data-field="race" value="${escapeAttr(sheet.race)}"></div>
        <div class="field"><label>Уровень</label><input type="number" data-field="level" value="${sheet.level}"></div>
        <div class="field"><label>Предыстория</label><input type="text" data-field="background" value="${escapeAttr(sheet.background)}"></div>
        <div class="field"><label>Мировоззрение</label><input type="text" data-field="alignment" value="${escapeAttr(sheet.alignment)}"></div>
        <div class="field"><label>Опыт</label><input type="number" data-field="experience" value="${sheet.experience}"></div>
        <div class="field"><label>Бонус мастерства</label><input type="number" data-field="proficiencyBonus" id="profBonusInput" value="${sheet.proficiencyBonus}"></div>
      </div>
    </div>

    <h2>Характеристики</h2>
    <div class="card"><div class="grid">${statsHtml}</div></div>

    <h2>Бой</h2>
    <div class="card">
      <div class="hp-row">
        <div class="field"><label>КД</label><input type="number" data-field="ac" value="${sheet.ac}"></div>
        <div class="field"><label>Инициатива</label><input type="number" data-field="initiative" value="${sheet.initiative}"></div>
        <div class="field"><label>Скорость</label><input type="number" data-field="speed" value="${sheet.speed}"></div>
      </div>
      <div class="hp-row">
        <div class="field"><label>HP текущие</label><input type="number" data-field="hp.current" value="${sheet.hp.current}"></div>
        <div class="field"><label>HP максимум</label><input type="number" data-field="hp.max" value="${sheet.hp.max}"></div>
        <div class="field"><label>Временные HP</label><input type="number" data-field="hp.temp" value="${sheet.hp.temp}"></div>
      </div>
      <div class="field"><label>Кости хитов</label><input type="text" data-field="hitDice" value="${escapeAttr(sheet.hitDice)}"></div>
      <div class="field"><label>Атаки</label><textarea data-field="attacks">${escapeHtml(sheet.attacks)}</textarea></div>
    </div>

    <h2>Спасброски</h2>
    <div class="card">${savesHtml}</div>

    <h2>Навыки</h2>
    <div class="card">
      <div class="field">
        <label>Лимит навыков с владением (0 = без ограничения, поставь по правилам класса/предыстории)</label>
        <input type="number" min="0" data-field="skillProficiencyLimit" value="${sheet.skillProficiencyLimit}">
      </div>
      <div class="hint" id="skillCountHint">Выбрано: ${proficientCount}${limit > 0 ? ' из ' + limit : ''}</div>
      ${skillsHtml}
    </div>

    <h2>Снаряжение</h2>
    <div class="card">
      <div class="grid" style="grid-template-columns: repeat(4, 1fr);">
        <div class="field"><label>ММ (медь)</label><input type="number" min="0" class="currency-input" data-currency="cp" value="${sheet.currency.cp}"></div>
        <div class="field"><label>СМ (серебро)</label><input type="number" min="0" class="currency-input" data-currency="sp" value="${sheet.currency.sp}"></div>
        <div class="field"><label>ЗМ (золото)</label><input type="number" min="0" class="currency-input" data-currency="gp" value="${sheet.currency.gp}"></div>
        <div class="field"><label>ПМ (платина)</label><input type="number" min="0" class="currency-input" data-currency="pp" value="${sheet.currency.pp}"></div>
      </div>
      <div class="hint" id="currencyTotal">Итого в золоте: ${fmtGold(totalInGold(sheet.currency))}</div>
      <textarea data-field="equipment">${escapeHtml(sheet.equipment)}</textarea>
    </div>

    <h2>Умения и особенности</h2>
    <div class="card">
      ${featuresHtml || '<div class="hint">Пока ничего не добавлено</div>'}
      <button class="add-btn" id="addFeatureBtn">+ Добавить умение</button>
    </div>

    <h2>Владения и языки</h2>
    <div class="card"><textarea data-field="proficienciesLanguages">${escapeHtml(sheet.proficienciesLanguages)}</textarea></div>

    <h2>Заклинания</h2>
    <div class="card">
      <div class="grid2">
        <div class="field"><label>Базовая характеристика</label><input type="text" data-field="spellcasting.ability" value="${escapeAttr(sheet.spellcasting.ability)}"></div>
        <div class="field"><label>Сложность спасброска</label><input type="text" data-field="spellcasting.saveDC" value="${escapeAttr(sheet.spellcasting.saveDC)}"></div>
      </div>
      <h2 style="margin-top:14px">Ячейки по уровням</h2>
      <div id="slotsContainer">${slotsHtml || '<div class="hint">Пока не добавлено ни одного уровня</div>'}</div>
      <button class="add-btn" id="addSlotBtn">+ Добавить уровень заклинаний</button>
      <div class="field" style="margin-top:12px"><label>Список заклинаний</label><textarea data-field="spellcasting.spells">${escapeHtml(sheet.spellcasting.spells)}</textarea></div>
    </div>

    <h2>Личность</h2>
    <div class="card">
      <div class="field"><label>Черты характера</label><textarea data-field="personalityTraits">${escapeHtml(sheet.personalityTraits)}</textarea></div>
      <div class="field"><label>Идеалы</label><textarea data-field="ideals">${escapeHtml(sheet.ideals)}</textarea></div>
      <div class="field"><label>Привязанности</label><textarea data-field="bonds">${escapeHtml(sheet.bonds)}</textarea></div>
      <div class="field"><label>Слабости</label><textarea data-field="flaws">${escapeHtml(sheet.flaws)}</textarea></div>
    </div>
  `;

  if (showBack) {
    document.getElementById('backBtn').addEventListener('click', renderDmList);
  }

  if (!canEdit) {
    appEl.querySelectorAll('input, textarea, button').forEach((el) => (el.disabled = true));
    return;
  }

  bindInputs();
  bindStatsAndSkills(sheet);
  bindSlots(sheet);
  bindFeatures(sheet);
}

function getCurrentEntry() {
  return STATE?.characters.find((c) => String(c.userId) === String(currentUserId));
}

function recomputeDerived(sheet) {
  Object.keys(sheet.stats).forEach((key) => {
    const el = appEl.querySelector(`[data-mod="stats.${key}"]`);
    if (el) el.textContent = fmtMod(abilityMod(sheet.stats[key]));
  });
  Object.keys(sheet.skills).forEach((key) => {
    const mod = abilityMod(sheet.stats[SKILL_ABILITY[key]]) + (sheet.skills[key] ? Number(sheet.proficiencyBonus || 0) : 0);
    const el = appEl.querySelector(`[data-mod="skills.${key}"]`);
    if (el) el.textContent = fmtMod(mod);
  });
  Object.keys(sheet.savingThrows).forEach((key) => {
    const mod = abilityMod(sheet.stats[key]) + (sheet.savingThrows[key] ? Number(sheet.proficiencyBonus || 0) : 0);
    const el = appEl.querySelector(`[data-mod="saves.${key}"]`);
    if (el) el.textContent = fmtMod(mod);
  });
  const hint = document.getElementById('skillCountHint');
  if (hint) {
    const limit = Number(sheet.skillProficiencyLimit || 0);
    hint.textContent = `Выбрано: ${countProficientSkills(sheet)}${limit > 0 ? ' из ' + limit : ''}`;
  }
}

function showAlert(message) {
  if (tg.showAlert) tg.showAlert(message);
  else alert(message);
}

function bindStatsAndSkills(sheet) {
  // Характеристики — влияют на все производные модификаторы
  appEl.querySelectorAll('.stat-input').forEach((el) => {
    el.addEventListener('input', () => {
      const key = el.dataset.stat;
      const value = Number(el.value);
      sheet.stats[key] = value;
      debounceSave(`stats.${key}`, value);
      recomputeDerived(sheet);
    });
  });

  // Бонус мастерства тоже влияет на модификаторы навыков/спасбросков
  const profInput = document.getElementById('profBonusInput');
  if (profInput) {
    profInput.addEventListener('input', () => {
      sheet.proficiencyBonus = Number(profInput.value);
      recomputeDerived(sheet);
    });
  }

  // Навыки — чекбокс владения + проверка лимита из правил
  appEl.querySelectorAll('.skill-check').forEach((el) => {
    el.addEventListener('change', () => {
      const key = el.dataset.skill;
      const limit = Number(sheet.skillProficiencyLimit || 0);
      if (el.checked && limit > 0 && countProficientSkills(sheet) >= limit) {
        el.checked = false;
        showAlert(`По твоему лимиту можно выбрать не больше ${limit} навыков с владением. Сначала сними отметку с другого навыка.`);
        return;
      }
      sheet.skills[key] = el.checked;
      debounceSave(`skills.${key}`, el.checked);
      recomputeDerived(sheet);
    });
  });

  appEl.querySelectorAll('.save-check').forEach((el) => {
    el.addEventListener('change', () => {
      const key = el.dataset.save;
      sheet.savingThrows[key] = el.checked;
      debounceSave(`savingThrows.${key}`, el.checked);
      recomputeDerived(sheet);
    });
  });

  const limitInput = appEl.querySelector('[data-field="skillProficiencyLimit"]');
  if (limitInput) {
    limitInput.addEventListener('input', () => {
      sheet.skillProficiencyLimit = Number(limitInput.value);
      recomputeDerived(sheet);
    });
  }

  // Деньги — пересчёт суммы в золоте на лету
  appEl.querySelectorAll('.currency-input').forEach((el) => {
    el.addEventListener('input', () => {
      const key = el.dataset.currency;
      const value = Number(el.value);
      sheet.currency[key] = value;
      debounceSave(`currency.${key}`, value);
      const totalEl = document.getElementById('currencyTotal');
      if (totalEl) totalEl.textContent = `Итого в золоте: ${fmtGold(totalInGold(sheet.currency))}`;
    });
  });
}

function bindSlots(sheet) {
  appEl.querySelectorAll('.slot-level, .slot-total').forEach((el) => {
    el.addEventListener('input', () => {
      const idx = Number(el.dataset.idx);
      const slot = sheet.spellcasting.slots[idx];
      if (!slot) return;
      if (el.classList.contains('slot-level')) slot.level = Number(el.value);
      else slot.total = Number(el.value);
      debounceSave('spellcasting.slots', sheet.spellcasting.slots);
      renderSheet(currentUserId, sheet, true, STATE.role === 'dm');
    });
  });

  appEl.querySelectorAll('.bubble').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.slotIdx);
      const bubbleIdx = Number(el.dataset.bubbleIdx);
      const slot = sheet.spellcasting.slots[idx];
      if (!slot) return;
      slot.used = bubbleIdx < slot.used ? bubbleIdx : bubbleIdx + 1;
      saveField('spellcasting.slots', sheet.spellcasting.slots);
      renderSheet(currentUserId, sheet, true, STATE.role === 'dm');
    });
  });

  appEl.querySelectorAll('[data-remove-slot]').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.removeSlot);
      sheet.spellcasting.slots.splice(idx, 1);
      saveField('spellcasting.slots', sheet.spellcasting.slots);
      renderSheet(currentUserId, sheet, true, STATE.role === 'dm');
    });
  });

  const addBtn = document.getElementById('addSlotBtn');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      const nextLevel = sheet.spellcasting.slots.length
        ? Math.max(...sheet.spellcasting.slots.map((s) => s.level)) + 1
        : 1;
      sheet.spellcasting.slots.push({ level: nextLevel, total: 1, used: 0 });
      saveField('spellcasting.slots', sheet.spellcasting.slots);
      renderSheet(currentUserId, sheet, true, STATE.role === 'dm');
    });
  }
}

function bindFeatures(sheet) {
  appEl.querySelectorAll('.feature-text').forEach((el) => {
    el.addEventListener('input', () => {
      const idx = Number(el.dataset.idx);
      sheet.featuresTraits[idx] = el.value;
      debounceSave('featuresTraits', sheet.featuresTraits);
    });
  });

  appEl.querySelectorAll('[data-remove-feature]').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.removeFeature);
      sheet.featuresTraits.splice(idx, 1);
      saveField('featuresTraits', sheet.featuresTraits);
      renderSheet(currentUserId, sheet, true, STATE.role === 'dm');
    });
  });

  const addBtn = document.getElementById('addFeatureBtn');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      sheet.featuresTraits.push('');
      saveField('featuresTraits', sheet.featuresTraits);
      renderSheet(currentUserId, sheet, true, STATE.role === 'dm');
    });
  }
}

const debounceTimers = {};
function debounceSave(field, value) {
  clearTimeout(debounceTimers[field]);
  debounceTimers[field] = setTimeout(() => saveField(field, value), 400);
}

function bindInputs() {
  appEl.querySelectorAll('[data-field]').forEach((el) => {
    const eventName = el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(eventName, () => {
      const field = el.dataset.field;
      let value;
      if (el.type === 'checkbox') value = el.checked;
      else if (el.type === 'number') value = Number(el.value);
      else value = el.value;
      debounceSave(field, value);
    });
  });
}

async function saveField(field, value) {
  try {
    await apiFetch(`/api/character/${currentUserId}?campaign=${campaignCode}`, {
      method: 'PATCH',
      body: JSON.stringify({ field, value })
    });
    flashSaved();
  } catch (e) {
    console.error('Ошибка сохранения', e);
  }
}

function flashSaved() {
  const badge = document.getElementById('savedBadge');
  if (!badge) return;
  badge.classList.add('show');
  clearTimeout(badge._timer);
  badge._timer = setTimeout(() => badge.classList.remove('show'), 1200);
}

socket.on('character-updated', ({ userId, field, value }) => {
  // Обновляем локальное состояние
  const entry = STATE?.characters.find((c) => String(c.userId) === String(userId));
  if (entry) {
    const keys = field.split('.');
    let obj = entry.sheet;
    for (let i = 0; i < keys.length - 1; i++) obj = obj[keys[i]];
    obj[keys[keys.length - 1]] = value;
  }

  if (String(userId) !== String(currentUserId)) {
    if (STATE?.role === 'dm' && currentUserId === null) renderDmList();
    return;
  }

  // Поля, требующие полной перерисовки раздела (списки, ячейки заклинаний, лимиты)
  const structuralFields = ['spellcasting.slots', 'featuresTraits', 'skills', 'savingThrows', 'skillProficiencyLimit', 'stats', 'currency'];
  if (structuralFields.some((f) => field === f || field.startsWith(f + '.'))) {
    renderSheet(currentUserId, entry.sheet, true, STATE.role === 'dm');
    return;
  }

  // Простое поле — обновляем "вживую", не трогая то, что человек сейчас печатает
  const input = appEl.querySelector(`[data-field="${field}"]`);
  if (input && document.activeElement !== input) {
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
  }
});

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}
function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, '&quot;');
}

load();
