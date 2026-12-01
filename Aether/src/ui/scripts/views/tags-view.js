// ============================================================================
// Aether UI View : Tags & Règles (Rule Builder ET/OU, Groupes, Création & Routage)
// Fichier : Aether/src/ui/scripts/views/tags-view.js
// ============================================================================

(function (global) {
    'use strict';

    const FIELDS = [
        { id: 'title', label: 'Titre', type: 'string' },
        { id: 'category', label: 'Catégorie', type: 'string' },
        { id: 'description', label: 'Description', type: 'string' },
        { id: 'rarity', label: 'Rareté', type: 'rarity' },
        { id: 'price', label: 'Prix marché (WB)', type: 'number' },
        { id: 'is_duplicate', label: 'Doublon', type: 'boolean' },
        { id: 'is_shiny', label: 'Shiny', type: 'boolean' },
        { id: 'attack', label: 'Attaque (ATK)', type: 'number' },
        { id: 'defense', label: 'Défense (DEF)', type: 'number' }
    ];

    const OPS_BY_TYPE = {
        string: [
            { id: 'contains', label: 'contient (liste ;)' },
            { id: 'not_contains', label: 'ne contient pas (;)' },
            { id: '=', label: 'est égal à (=)' },
            { id: '!=', label: 'différent de (!=)' },
            { id: 'regex', label: 'regex' }
        ],
        number: [
            { id: '>', label: '>' },
            { id: '>=', label: '≥' },
            { id: '<', label: '<' },
            { id: '<=', label: '≤' },
            { id: '=', label: '=' },
            { id: '!=', label: '≠' }
        ],
        rarity: [
            { id: '=', label: 'est (=)' },
            { id: '!=', label: 'n\'est pas (!=)' },
            { id: '>=', label: 'au moins (≥)' },
            { id: '<=', label: 'au plus (≤)' }
        ],
        boolean: [
            { id: '=', label: 'est' }
        ]
    };

    function createDefaultCondition() {
        return { type: 'condition', field: 'title', operator: 'contains', value: '' };
    }

    function createDefaultGroup(logic = 'AND') {
        return { type: 'group', logic, children: [createDefaultCondition()] };
    }

    function createTagsView() {
        const Aether = global.Aether;
        let activeTab = 'rules';
        let config = { version: 1, tagGroups: [], accountRoutes: [], rules: [] };
        let tagsByAccount = {};
        let selectedRuleId = null;
        let selectedRouteId = null;
        let selectedCreateAccounts = new Set();
        let dirty = false;

        function uid(prefix) {
            return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        }

        function markDirty() {
            dirty = true;
            const saveBtn = document.getElementById('btn-tags-save-config');
            if (saveBtn) saveBtn.textContent = 'Sauvegarder *';
        }

        function clearDirty() {
            dirty = false;
            const saveBtn = document.getElementById('btn-tags-save-config');
            if (saveBtn) saveBtn.textContent = 'Sauvegarder';
        }

        function getFieldDef(fieldId) {
            return FIELDS.find(f => f.id === fieldId) || FIELDS[0];
        }

        function getAccountLabel(acc) {
            return acc?.username || acc?.authCache?.username || acc?.label || acc?.id || 'Compte';
        }

        function switchSubTab(tab) {
            activeTab = tab;
            document.querySelectorAll('#view-tags [data-tags-tab]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.tagsTab === tab);
            });
            document.querySelectorAll('#view-tags .tags-pane').forEach(pane => {
                pane.hidden = pane.id !== `tags-pane-${tab}`;
            });
            renderActiveTab();
        }

        async function loadConfigAndTags(showToast = false, preserveDirtyConfig = false) {
            try {
                const shouldKeepLocalConfig = preserveDirtyConfig && dirty;
                const [cfg, allTags] = await Promise.all([
                    shouldKeepLocalConfig ? Promise.resolve(null) : Aether.invoke('autotag:get-config'),
                    Aether.invoke('tags:list-all-accounts')
                ]);
                if (cfg && typeof cfg === 'object') config = cfg;
                if (allTags && typeof allTags === 'object') tagsByAccount = allTags;

                if (selectedCreateAccounts.size === 0) {
                    (Aether.state.accounts || []).forEach(a => selectedCreateAccounts.add(a.id));
                }
                if (!selectedRuleId && config.rules.length > 0) selectedRuleId = config.rules[0].id;
                if (!selectedRouteId && config.accountRoutes.length > 0) selectedRouteId = config.accountRoutes[0].id;

                if (!shouldKeepLocalConfig) clearDirty();
                renderActiveTab();
                if (showToast) Aether.toast('Tags de tous les comptes chargés.', 'success', 2000);
            } catch (err) {
                Aether.toast(`Chargement tags/règles : ${err.message}`, 'error');
            }
        }

        async function saveConfig(showToast = true) {
            try {
                const saved = await Aether.invoke('autotag:save-config', config);
                if (saved) config = saved;
                clearDirty();
                if (showToast) Aether.toast('Configuration Auto-Tagging sauvegardée.', 'success', 2000);
            } catch (err) {
                Aether.toast(`Sauvegarde échouée : ${err.message}`, 'error');
            }
        }

        function buildAccountTagOptions(accountId, selectedTagId = '') {
            const tags = Array.isArray(tagsByAccount[accountId]) ? tagsByAccount[accountId] : [];
            const opts = [`<option value="">— Aucun tag —</option>`];
            for (const t of tags) {
                const sel = t.id === selectedTagId ? 'selected' : '';
                opts.push(`<option value="${Aether.escapeHtml(t.id)}" ${sel}>${Aether.escapeHtml(t.name)}</option>`);
            }
            return opts.join('');
        }

        // ====================================================================
        // RENDERER RÉCURSIF DU RULE BUILDER (ET / OU)
        // ====================================================================

        function buildRuleTreeElement(groupNode, onChange, depth = 0, onRemoveSelf = null) {
            const box = document.createElement('div');
            box.className = `rb-group ${depth > 0 ? 'rb-group-nested' : ''}`;

            const head = document.createElement('div');
            head.className = 'rb-group-head';

            const logicBtn = document.createElement('button');
            logicBtn.type = 'button';
            logicBtn.className = `rb-logic-pill ${groupNode.logic === 'OR' ? 'is-or' : 'is-and'}`;
            logicBtn.textContent = groupNode.logic === 'OR' ? 'OU (au moins une)' : 'ET (toutes)';
            logicBtn.title = 'Cliquer pour basculer ET / OU';
            logicBtn.addEventListener('click', () => {
                groupNode.logic = groupNode.logic === 'OR' ? 'AND' : 'OR';
                onChange();
            });

            const addCondBtn = document.createElement('button');
            addCondBtn.type = 'button';
            addCondBtn.className = 'btn btn-ghost btn-xs';
            addCondBtn.textContent = '+ Condition';
            addCondBtn.addEventListener('click', () => {
                groupNode.children.push(createDefaultCondition());
                onChange();
            });

            const addSubBtn = document.createElement('button');
            addSubBtn.type = 'button';
            addSubBtn.className = 'btn btn-ghost btn-xs';
            addSubBtn.textContent = '+ Groupe ET/OU';
            addSubBtn.addEventListener('click', () => {
                groupNode.children.push(createDefaultGroup(groupNode.logic === 'AND' ? 'OR' : 'AND'));
                onChange();
            });

            head.appendChild(logicBtn);
            head.appendChild(addCondBtn);
            head.appendChild(addSubBtn);

            if (onRemoveSelf) {
                const delGrpBtn = document.createElement('button');
                delGrpBtn.type = 'button';
                delGrpBtn.className = 'btn btn-danger btn-xs';
                delGrpBtn.style.marginLeft = 'auto';
                delGrpBtn.textContent = 'Supprimer groupe';
                delGrpBtn.addEventListener('click', onRemoveSelf);
                head.appendChild(delGrpBtn);
            }

            box.appendChild(head);

            const body = document.createElement('div');
            body.className = 'rb-group-children';

            (groupNode.children || []).forEach((child, idx) => {
                if (child.type === 'group' || Array.isArray(child.children)) {
                    const nested = buildRuleTreeElement(child, onChange, depth + 1, () => {
                        groupNode.children.splice(idx, 1);
                        if (groupNode.children.length === 0) groupNode.children.push(createDefaultCondition());
                        onChange();
                    });
                    body.appendChild(nested);
                    return;
                }

                const row = document.createElement('div');
                row.className = 'rb-cond-row';

                const fDef = getFieldDef(child.field);
                const ops = OPS_BY_TYPE[fDef.type] || OPS_BY_TYPE.string;
                if (!ops.some(o => o.id === child.operator)) {
                    child.operator = ops[0].id;
                }

                const fieldSel = document.createElement('select');
                fieldSel.className = 'select select-sm';
                fieldSel.innerHTML = FIELDS.map(f => `<option value="${f.id}" ${f.id === child.field ? 'selected' : ''}>${f.label}</option>`).join('');
                fieldSel.addEventListener('change', () => {
                    child.field = fieldSel.value;
                    const nextType = getFieldDef(child.field).type;
                    child.operator = (OPS_BY_TYPE[nextType] || OPS_BY_TYPE.string)[0].id;
                    if (nextType === 'boolean') child.value = 'true';
                    else if (nextType === 'rarity') child.value = 'UR';
                    else if (nextType === 'number') child.value = 100;
                    else child.value = '';
                    onChange();
                });

                const opSel = document.createElement('select');
                opSel.className = 'select select-sm';
                opSel.innerHTML = ops.map(o => `<option value="${o.id}" ${o.id === child.operator ? 'selected' : ''}>${o.label}</option>`).join('');
                opSel.addEventListener('change', () => {
                    child.operator = opSel.value;
                    markDirty();
                });

                let valEl;
                if (fDef.type === 'rarity') {
                    valEl = document.createElement('select');
                    valEl.className = 'select select-sm';
                    valEl.innerHTML = Aether.RARITIES.map(r => `<option value="${r}" ${String(child.value).toUpperCase() === r ? 'selected' : ''}>${r}</option>`).join('');
                    valEl.addEventListener('change', () => { child.value = valEl.value; markDirty(); });
                } else if (fDef.type === 'boolean') {
                    valEl = document.createElement('select');
                    valEl.className = 'select select-sm';
                    const isTrue = String(child.value) !== 'false';
                    valEl.innerHTML = `<option value="true" ${isTrue ? 'selected' : ''}>Oui</option><option value="false" ${!isTrue ? 'selected' : ''}>Non</option>`;
                    valEl.addEventListener('change', () => { child.value = valEl.value; markDirty(); });
                } else if (fDef.type === 'number') {
                    valEl = document.createElement('input');
                    valEl.type = 'number';
                    valEl.className = 'input input-sm';
                    valEl.value = child.value !== '' ? child.value : 0;
                    valEl.addEventListener('input', () => { child.value = Number(valEl.value); markDirty(); });
                } else {
                    valEl = document.createElement('input');
                    valEl.type = 'text';
                    valEl.className = 'input rb-val-input';
                    valEl.placeholder = child.operator === 'regex' ? 'Expression régulière…' : 'Mots-clés séparés par ;';
                    valEl.value = child.value ?? '';
                    valEl.addEventListener('input', () => { child.value = valEl.value; markDirty(); });
                }

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-ghost btn-xs';
                delBtn.title = 'Supprimer cette condition';
                delBtn.textContent = '✕';
                delBtn.disabled = groupNode.children.length <= 1 && depth === 0;
                delBtn.addEventListener('click', () => {
                    groupNode.children.splice(idx, 1);
                    if (groupNode.children.length === 0) groupNode.children.push(createDefaultCondition());
                    onChange();
                });

                row.appendChild(fieldSel);
                row.appendChild(opSel);
                row.appendChild(valEl);
                row.appendChild(delBtn);
                body.appendChild(row);
            });

            box.appendChild(body);
            return box;
        }

        // ====================================================================
        // ONGLET 1 : RÈGLES STANDARDS (ET / OU)
        // ====================================================================

        function renderRulesTab() {
            const listEl = document.getElementById('tags-rules-list');
            const editorEl = document.getElementById('tags-rule-editor');
            if (!listEl || !editorEl) return;

            const groupMap = new Map(config.tagGroups.map(g => [g.id, g]));

            if (config.rules.length === 0) {
                listEl.innerHTML = `<div class="muted-empty">Aucune règle créée.</div>`;
                editorEl.innerHTML = `
                    <div class="empty-state">
                        <p class="empty-state-title">Aucune règle sélectionnée</p>
                        <span class="empty-state-desc">Crée une règle ET/OU pour appliquer automatiquement un groupe de tags selon le prix, la rareté, les doublons ou les mots-clés.</span>
                    </div>
                `;
                return;
            }

            if (!config.rules.some(r => r.id === selectedRuleId)) {
                selectedRuleId = config.rules[0].id;
            }

            listEl.innerHTML = config.rules.map(r => {
                const grp = groupMap.get(r.tagGroupId);
                const isSel = r.id === selectedRuleId;
                return `
                    <button type="button" class="tags-list-item ${isSel ? 'active' : ''} ${!r.enabled ? 'is-disabled' : ''}" data-select-rule="${Aether.escapeHtml(r.id)}">
                        <span class="tags-list-dot" style="background:${Aether.sanitizeColor(grp?.color, '#6B6F82')}"></span>
                        <span class="tags-list-main">
                            <strong>${Aether.escapeHtml(r.name)}</strong>
                            <span class="label-xs">${grp ? Aether.escapeHtml(grp.name) : 'Aucun groupe lié'}</span>
                        </span>
                    </button>
                `;
            }).join('');

            listEl.querySelectorAll('[data-select-rule]').forEach(btn => {
                btn.addEventListener('click', () => {
                    selectedRuleId = btn.dataset.selectRule;
                    renderRulesTab();
                });
            });

            const rule = config.rules.find(r => r.id === selectedRuleId);
            if (!rule) return;

            editorEl.innerHTML = `
                <div class="rb-editor-head">
                    <div class="toolbar-row" style="flex:1;">
                        <input type="text" id="rb-rule-name" class="input" value="${Aether.escapeHtml(rule.name)}" placeholder="Nom de la règle…" style="flex:1;min-width:180px;">
                        <select id="rb-rule-group" class="select" aria-label="Groupe de tags cible">
                            <option value="">— Groupe de tags cible —</option>
                            ${config.tagGroups.map(g => `<option value="${Aether.escapeHtml(g.id)}" ${g.id === rule.tagGroupId ? 'selected' : ''}>${Aether.escapeHtml(g.name)}</option>`).join('')}
                        </select>
                        <label class="checkbox-inline">
                            <input type="checkbox" id="rb-rule-enabled" ${rule.enabled ? 'checked' : ''}>
                            <span>Active</span>
                        </label>
                    </div>
                    <div class="toolbar-row">
                        <button type="button" id="btn-rb-test-rule" class="btn btn-secondary btn-sm">Tester sur ma collection</button>
                        <button type="button" id="btn-rb-delete-rule" class="btn btn-danger btn-sm">Supprimer</button>
                    </div>
                </div>
                <div id="rb-rule-tree-host" class="mt-12"></div>
            `;

            document.getElementById('rb-rule-name')?.addEventListener('input', (e) => {
                rule.name = e.target.value;
                markDirty();
                const item = listEl.querySelector(`[data-select-rule="${CSS.escape(rule.id)}"] strong`);
                if (item) item.textContent = rule.name || 'Sans nom';
            });

            document.getElementById('rb-rule-group')?.addEventListener('change', (e) => {
                rule.tagGroupId = e.target.value;
                markDirty();
                renderRulesTab();
            });

            document.getElementById('rb-rule-enabled')?.addEventListener('change', (e) => {
                rule.enabled = e.target.checked;
                markDirty();
                renderRulesTab();
            });

            document.getElementById('btn-rb-delete-rule')?.addEventListener('click', () => {
                config.rules = config.rules.filter(r => r.id !== rule.id);
                selectedRuleId = config.rules[0]?.id || null;
                markDirty();
                renderRulesTab();
            });

            document.getElementById('btn-rb-test-rule')?.addEventListener('click', async () => {
                await saveConfig(false);
                const sample = (Aether.state.collection || []).slice(0, 200);
                if (sample.length === 0) {
                    Aether.toast('Aucune carte dans le cache collection pour tester.', 'info');
                    return;
                }
                await Aether.bulkRecapModal?.openPreview?.({
                    title: `Test Auto-Tagging (${sample.length} cartes)`,
                    subtitle: 'Prévisualisation dry-run — ajuste ou retire les tags avant de confirmer l\'application.',
                    cards: sample
                });
            });

            const host = document.getElementById('rb-rule-tree-host');
            if (host) {
                host.appendChild(buildRuleTreeElement(rule.rootGroup, () => {
                    markDirty();
                    renderRulesTab();
                }));
            }
        }

        // ====================================================================
        // ONGLET 2 : CRÉATEUR MULTI-COMPTES & GROUPES DE TAGS LIÉS
        // ====================================================================

        function renderGroupsTab() {
            const pickerEl = document.getElementById('multi-tag-accounts-picker');
            const matrixEl = document.getElementById('tags-groups-matrix');
            const accounts = Aether.state.accounts || [];

            if (pickerEl) {
                if (accounts.length === 0) {
                    pickerEl.innerHTML = `<span class="label-xs">Aucun compte chargé.</span>`;
                } else {
                    pickerEl.innerHTML = accounts.map(acc => {
                        const active = selectedCreateAccounts.has(acc.id);
                        return `
                            <button type="button" class="chip ${active ? 'active' : ''}" data-pick-acc="${Aether.escapeHtml(acc.id)}">
                                ${Aether.escapeHtml(getAccountLabel(acc))}
                            </button>
                        `;
                    }).join('');
                }
            }

            if (!matrixEl) return;

            if (config.tagGroups.length === 0) {
                matrixEl.innerHTML = `<div class="muted-empty">Aucun groupe de tags lié. Crée un tag multi-comptes ci-dessus ou ajoute un groupe pour lier des tags existants.</div>`;
                return;
            }

            matrixEl.innerHTML = config.tagGroups.map(grp => `
                <article class="tag-group-card" data-group-id="${Aether.escapeHtml(grp.id)}">
                    <div class="tag-group-card-head">
                        <input type="color" class="color-input" data-grp-color value="${Aether.sanitizeColor(grp.color, '#F2683A')}" aria-label="Couleur du groupe">
                        <input type="text" class="input" data-grp-name value="${Aether.escapeHtml(grp.name)}" placeholder="Nom du groupe (ex: >500)" style="flex:1;max-width:260px;">
                        <button type="button" class="btn btn-danger btn-xs" data-grp-del style="margin-left:auto;">Supprimer</button>
                    </div>
                    <div class="tag-group-bindings">
                        ${accounts.map(acc => `
                            <div class="tag-binding-row">
                                <span class="tag-binding-acc">
                                    <span class="status-dot ${Boolean(acc.isAuthenticated ?? acc.authenticated) ? 'online' : 'offline'}"></span>
                                    <span>${Aether.escapeHtml(getAccountLabel(acc))}</span>
                                </span>
                                <select class="select select-sm" data-grp-bind="${Aether.escapeHtml(acc.id)}">
                                    ${buildAccountTagOptions(acc.id, grp.bindings?.[acc.id] || '')}
                                </select>
                            </div>
                        `).join('')}
                    </div>
                </article>
            `).join('');

            matrixEl.querySelectorAll('.tag-group-card').forEach(card => {
                const grp = config.tagGroups.find(g => g.id === card.dataset.groupId);
                if (!grp) return;

                card.querySelector('[data-grp-name]')?.addEventListener('input', (e) => {
                    grp.name = e.target.value;
                    markDirty();
                });
                card.querySelector('[data-grp-color]')?.addEventListener('input', (e) => {
                    grp.color = e.target.value;
                    markDirty();
                });
                card.querySelector('[data-grp-del]')?.addEventListener('click', () => {
                    config.tagGroups = config.tagGroups.filter(g => g.id !== grp.id);
                    markDirty();
                    renderGroupsTab();
                });
                card.querySelectorAll('[data-grp-bind]').forEach(sel => {
                    sel.addEventListener('change', () => {
                        const accId = sel.dataset.grpBind;
                        if (sel.value) grp.bindings[accId] = sel.value;
                        else delete grp.bindings[accId];
                        markDirty();
                    });
                });
            });
        }

        // ====================================================================
        // ONGLET 3 : ROUTAGE COMPTES (COMPTE CIBLE VS TAG PARENT SUR ALTS)
        // ====================================================================

        function renderRoutesTab() {
            const listEl = document.getElementById('tags-routes-list');
            const editorEl = document.getElementById('tags-route-editor');
            if (!listEl || !editorEl) return;

            const accounts = Aether.state.accounts || [];

            if (config.accountRoutes.length === 0) {
                listEl.innerHTML = `<div class="muted-empty">Aucune route de compte.</div>`;
                editorEl.innerHTML = `
                    <div class="empty-state">
                        <p class="empty-state-title">Mode Tag de Compte / Routage</p>
                        <span class="empty-state-desc">Définis un compte cible (ex: 420askaat) avec ses sous-règles détaillées (Êtres vivants, Marseille…), et un tag parent unique (ex: Askaat) appliqué automatiquement sur les alts dès qu'une sous-règle matche.</span>
                    </div>
                `;
                return;
            }

            if (!config.accountRoutes.some(r => r.id === selectedRouteId)) {
                selectedRouteId = config.accountRoutes[0].id;
            }

            listEl.innerHTML = config.accountRoutes.map(r => {
                const targetAcc = accounts.find(a => a.id === r.targetAccountId);
                const isSel = r.id === selectedRouteId;
                return `
                    <button type="button" class="tags-list-item ${isSel ? 'active' : ''} ${!r.enabled ? 'is-disabled' : ''}" data-select-route="${Aether.escapeHtml(r.id)}">
                        <span class="tags-list-dot" style="background:var(--accent)"></span>
                        <span class="tags-list-main">
                            <strong>${Aether.escapeHtml(r.name)}</strong>
                            <span class="label-xs">Cible : ${Aether.escapeHtml(getAccountLabel(targetAcc))} · ${(r.subRules || []).length} sous-règle(s)</span>
                        </span>
                    </button>
                `;
            }).join('');

            listEl.querySelectorAll('[data-select-route]').forEach(btn => {
                btn.addEventListener('click', () => {
                    selectedRouteId = btn.dataset.selectRoute;
                    renderRoutesTab();
                });
            });

            const route = config.accountRoutes.find(r => r.id === selectedRouteId);
            if (!route) return;

            const altAccounts = accounts.filter(a => a.id !== route.targetAccountId);

            editorEl.innerHTML = `
                <div class="rb-editor-head">
                    <div class="toolbar-row" style="flex:1;">
                        <input type="text" id="route-name-input" class="input" value="${Aether.escapeHtml(route.name)}" placeholder="Nom du routage (ex: Askaat)" style="min-width:160px;flex:1;">
                        <select id="route-target-acc" class="select" aria-label="Compte cible">
                            <option value="">— Compte cible —</option>
                            ${accounts.map(a => `<option value="${Aether.escapeHtml(a.id)}" ${a.id === route.targetAccountId ? 'selected' : ''}>Cible : ${Aether.escapeHtml(getAccountLabel(a))}</option>`).join('')}
                        </select>
                        <label class="checkbox-inline">
                            <input type="checkbox" id="route-enabled-chk" ${route.enabled ? 'checked' : ''}>
                            <span>Active</span>
                        </label>
                    </div>
                    <button type="button" id="btn-route-delete" class="btn btn-danger btn-sm">Supprimer</button>
                </div>

                <div class="route-parent-section">
                    <span class="editorial-eyebrow">Tag parent appliqué sur les autres comptes (alts)</span>
                    <p class="label-xs" style="margin:4px 0 10px;">Si une carte sur un alt remplit au moins une sous-règle ci-dessous, ce tag parent unique sera appliqué à la place des sous-tags.</p>
                    <div class="tag-group-bindings">
                        ${altAccounts.length === 0 ? `<span class="label-xs">Aucun autre compte configuré.</span>` : altAccounts.map(alt => `
                            <div class="tag-binding-row">
                                <span class="tag-binding-acc">
                                    <span class="status-dot ${Boolean(alt.isAuthenticated ?? alt.authenticated) ? 'online' : 'offline'}"></span>
                                    <span>${Aether.escapeHtml(getAccountLabel(alt))}</span>
                                </span>
                                <select class="select select-sm" data-route-parent-bind="${Aether.escapeHtml(alt.id)}">
                                    ${buildAccountTagOptions(alt.id, route.parentBindings?.[alt.id] || '')}
                                </select>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <div class="route-subrules-section">
                    <div class="panel-head">
                        <div>
                            <h4>Sous-règles détaillées (sur le compte cible)</h4>
                            <span class="label-xs">Sur le compte cible, chaque sous-règle applique son sous-tag dédié.</span>
                        </div>
                        <button type="button" id="btn-route-add-sub" class="btn btn-secondary btn-sm">+ Sous-règle</button>
                    </div>
                    <div id="route-subrules-host" class="route-subrules-host"></div>
                </div>
            `;

            document.getElementById('route-name-input')?.addEventListener('input', (e) => {
                route.name = e.target.value;
                markDirty();
                const item = listEl.querySelector(`[data-select-route="${CSS.escape(route.id)}"] strong`);
                if (item) item.textContent = route.name || 'Route';
            });

            document.getElementById('route-target-acc')?.addEventListener('change', (e) => {
                route.targetAccountId = e.target.value;
                markDirty();
                renderRoutesTab();
            });

            document.getElementById('route-enabled-chk')?.addEventListener('change', (e) => {
                route.enabled = e.target.checked;
                markDirty();
                renderRoutesTab();
            });

            document.getElementById('btn-route-delete')?.addEventListener('click', () => {
                config.accountRoutes = config.accountRoutes.filter(r => r.id !== route.id);
                selectedRouteId = config.accountRoutes[0]?.id || null;
                markDirty();
                renderRoutesTab();
            });

            editorEl.querySelectorAll('[data-route-parent-bind]').forEach(sel => {
                sel.addEventListener('change', () => {
                    const altId = sel.dataset.routeParentBind;
                    if (sel.value) route.parentBindings[altId] = sel.value;
                    else delete route.parentBindings[altId];
                    markDirty();
                });
            });

            document.getElementById('btn-route-add-sub')?.addEventListener('click', () => {
                route.subRules.push({
                    id: uid('sub'),
                    name: 'Nouvelle sous-règle',
                    enabled: true,
                    targetTagId: '',
                    rootGroup: createDefaultGroup('AND')
                });
                markDirty();
                renderRoutesTab();
            });

            const subsHost = document.getElementById('route-subrules-host');
            if (subsHost) {
                if (!route.subRules || route.subRules.length === 0) {
                    subsHost.innerHTML = `<div class="muted-empty">Ajoute une sous-règle (ex: Êtres vivants, Marseille) pour activer ce routage.</div>`;
                } else {
                    route.subRules.forEach((sub, idx) => {
                        const card = document.createElement('div');
                        card.className = 'route-subrule-card';
                        card.innerHTML = `
                            <div class="toolbar-row" style="margin-bottom:8px;">
                                <input type="text" class="input" data-sub-name value="${Aether.escapeHtml(sub.name)}" placeholder="Nom (ex: Êtres vivants)" style="flex:1;min-width:160px;">
                                <select class="select select-sm" data-sub-tag aria-label="Sous-tag sur le compte cible">
                                    ${buildAccountTagOptions(route.targetAccountId, sub.targetTagId || '')}
                                </select>
                                <label class="checkbox-inline">
                                    <input type="checkbox" data-sub-enabled ${sub.enabled ? 'checked' : ''}>
                                    <span>Active</span>
                                </label>
                                <button type="button" class="btn btn-ghost btn-xs" data-sub-del>✕</button>
                            </div>
                        `;

                        card.querySelector('[data-sub-name]')?.addEventListener('input', (e) => {
                            sub.name = e.target.value;
                            markDirty();
                        });
                        card.querySelector('[data-sub-tag]')?.addEventListener('change', (e) => {
                            sub.targetTagId = e.target.value;
                            markDirty();
                        });
                        card.querySelector('[data-sub-enabled]')?.addEventListener('change', (e) => {
                            sub.enabled = e.target.checked;
                            markDirty();
                        });
                        card.querySelector('[data-sub-del]')?.addEventListener('click', () => {
                            route.subRules.splice(idx, 1);
                            markDirty();
                            renderRoutesTab();
                        });

                        card.appendChild(buildRuleTreeElement(sub.rootGroup, () => {
                            markDirty();
                            renderRoutesTab();
                        }));
                        subsHost.appendChild(card);
                    });
                }
            }
        }

        function renderActiveTab() {
            if (activeTab === 'rules') renderRulesTab();
            else if (activeTab === 'groups') renderGroupsTab();
            else if (activeTab === 'routes') renderRoutesTab();
        }

        function init() {
            document.querySelectorAll('#view-tags [data-tags-tab]').forEach(btn => {
                btn.addEventListener('click', () => switchSubTab(btn.dataset.tagsTab));
            });

            document.getElementById('btn-tags-reload-all')?.addEventListener('click', () => loadConfigAndTags(true));
            document.getElementById('btn-tags-save-config')?.addEventListener('click', () => saveConfig(true));

            document.getElementById('btn-rule-add')?.addEventListener('click', () => {
                const newRule = {
                    id: uid('rule'),
                    name: 'Nouvelle règle',
                    enabled: true,
                    tagGroupId: config.tagGroups[0]?.id || '',
                    rootGroup: createDefaultGroup('AND')
                };
                config.rules.push(newRule);
                selectedRuleId = newRule.id;
                markDirty();
                renderRulesTab();
            });

            document.getElementById('btn-group-add')?.addEventListener('click', () => {
                config.tagGroups.push({
                    id: uid('grp'),
                    name: 'Nouveau groupe',
                    color: '#F2683A',
                    bindings: {}
                });
                markDirty();
                renderGroupsTab();
            });

            document.getElementById('btn-route-add')?.addEventListener('click', () => {
                const mainAcc = Aether.getMainAccount();
                const newRoute = {
                    id: uid('route'),
                    name: mainAcc?.username || mainAcc?.authCache?.username || mainAcc?.label || 'Route Compte',
                    enabled: true,
                    targetAccountId: mainAcc?.id || '',
                    parentBindings: {},
                    subRules: [{
                        id: uid('sub'),
                        name: 'Sous-règle #1',
                        enabled: true,
                        targetTagId: '',
                        rootGroup: createDefaultGroup('AND')
                    }]
                };
                config.accountRoutes.push(newRoute);
                selectedRouteId = newRoute.id;
                markDirty();
                renderRoutesTab();
            });

            // Sélecteur de comptes pour le créateur multi-comptes
            document.getElementById('multi-tag-accounts-picker')?.addEventListener('click', (e) => {
                const chip = e.target.closest('[data-pick-acc]');
                if (!chip) return;
                const accId = chip.dataset.pickAcc;
                if (selectedCreateAccounts.has(accId)) selectedCreateAccounts.delete(accId);
                else selectedCreateAccounts.add(accId);
                renderGroupsTab();
            });

            document.getElementById('btn-multi-tag-select-all')?.addEventListener('click', () => {
                (Aether.state.accounts || []).forEach(a => selectedCreateAccounts.add(a.id));
                renderGroupsTab();
            });

            document.getElementById('btn-multi-tag-select-none')?.addEventListener('click', () => {
                selectedCreateAccounts.clear();
                renderGroupsTab();
            });

            document.getElementById('btn-multi-tag-create')?.addEventListener('click', async (ev) => {
                const btn = ev.currentTarget;
                const nameInp = document.getElementById('multi-tag-name');
                const colorInp = document.getElementById('multi-tag-color');
                const autoLinkChk = document.getElementById('multi-tag-autolink');

                const name = (nameInp?.value || '').trim();
                const color = colorInp?.value || '#F2683A';
                const targetIds = Array.from(selectedCreateAccounts);

                if (!name) {
                    Aether.toast('Saisis un nom pour le tag à créer.', 'info');
                    return;
                }
                if (targetIds.length === 0) {
                    Aether.toast('Sélectionne au moins un compte cible.', 'info');
                    return;
                }

                btn.disabled = true;
                try {
                    const res = await Aether.invoke('tags:create-multi', { accountIds: targetIds, name, color });
                    const createdMap = res?.createdByAccount || {};
                    const createdCount = Object.keys(createdMap).length;

                    // Recharger le cache des tags de tous les comptes
                    const freshTags = await Aether.invoke('tags:list-all-accounts');
                    if (freshTags) tagsByAccount = freshTags;

                    if (autoLinkChk?.checked && createdCount > 0) {
                        const bindings = {};
                        for (const [accId, tagObj] of Object.entries(createdMap)) {
                            if (tagObj?.id) bindings[accId] = tagObj.id;
                        }
                        config.tagGroups.push({
                            id: uid('grp'),
                            name,
                            color,
                            bindings
                        });
                        await saveConfig(false);
                    }

                    if (nameInp) nameInp.value = '';
                    renderGroupsTab();
                    const errCount = (res?.errors || []).length;
                    Aether.toast(
                        `Tag "${name}" prêt sur ${createdCount} compte(s)${errCount > 0 ? ` (${errCount} erreur(s))` : ''}.`,
                        errCount > 0 ? 'info' : 'success'
                    );
                } catch (err) {
                    Aether.toast(`Création échouée : ${err.message}`, 'error');
                } finally {
                    btn.disabled = false;
                }
            });
        }

        return {
            init,
            onShow: () => loadConfigAndTags(false, true),
            onAccountsUpdated: () => {
                if (Aether.state.activeView === 'tags') renderActiveTab();
            }
        };
    }

    global.Aether.views.tags = createTagsView();
})(typeof window !== 'undefined' ? window : globalThis);
