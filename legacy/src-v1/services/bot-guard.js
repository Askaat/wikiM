// ============================================================
// WikiM - Services: Bot Guard & Challenge Interceptor (SRP: Anti-Bot)
// ============================================================
(function(W) {
    'use strict';

    class WikiMBotGuard {
        constructor() {
            this._isChallenged = false;
            this._challengeTimestamp = 0;
            this._listeners = new Set();
        }

        isChallenged() {
            return this._isChallenged;
        }

        onChallengeStateChange(listener) {
            this._listeners.add(listener);
            return () => this._listeners.delete(listener);
        }

        checkResponse(status, responseData) {
            const is403 = status === 403;
            let requiresHuman = false;

            if (responseData && typeof responseData === 'object') {
                requiresHuman = !!(
                    responseData.human_verification_required ||
                    responseData.requires_verification ||
                    responseData.challenge_required ||
                    responseData.turnstile_required ||
                    (responseData.error && typeof responseData.error === 'string' && /verification|turnstile|human|captcha/i.test(responseData.error))
                );
            }

            if (is403 || requiresHuman) {
                this.triggerChallenge({
                    status,
                    timestamp: Date.now(),
                    reason: is403 ? 'HTTP_403_FORBIDDEN' : 'HUMAN_VERIFICATION_REQUIRED'
                });
                return true;
            }

            return false;
        }

        triggerChallenge(details = {}) {
            if (!this._isChallenged) {
                this._isChallenged = true;
                this._challengeTimestamp = Date.now();
                console.warn('[WikiMBotGuard] 🛡️ Challenge Cloudflare Turnstile détecté ! Suspension des tâches automatisées.');

                // Pause de la file d'attente globale si active
                if (W.WikiM?.services?.queue) {
                    W.WikiM.services.queue.pause();
                }

                this._notify(true, details);
            }
        }

        resolveChallenge() {
            if (this._isChallenged) {
                this._isChallenged = false;
                console.log('[WikiMBotGuard] ✓ Challenge anti-bot résolu avec succès. Reprise des requêtes.');

                // Reprise de la file d'attente globale
                if (W.WikiM?.services?.queue) {
                    W.WikiM.services.queue.resume();
                }

                this._notify(false, { resolvedAt: Date.now() });
            }
        }

        _notify(isChallenged, details) {
            for (const listener of this._listeners) {
                try { listener(isChallenged, details); }
                catch (e) { console.error('[WikiMBotGuard] Error in challenge listener:', e); }
            }
        }
    }

    const botGuard = new WikiMBotGuard();

    W.WikiM = W.WikiM || {};
    W.WikiM.services = W.WikiM.services || {};
    W.WikiM.services.botGuard = botGuard;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
