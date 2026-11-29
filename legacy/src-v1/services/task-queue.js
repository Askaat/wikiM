// ============================================================
// WikiM - Services: Resilient Task Queue (SRP: Concurrency & Rate Limiting)
// ============================================================
(function(W) {
    'use strict';

    class ResilientTaskQueue {
        constructor(options = {}) {
            this.concurrency = options.concurrency || 1;
            this.baseDelay = options.baseDelay || 250; // ms
            this.jitter = options.jitter || 150;       // ms
            this.queue = [];
            this.activeCount = 0;
            this.isPaused = false;
        }

        async enqueue(taskFn, priority = 0) {
            return new Promise((resolve, reject) => {
                const item = { taskFn, priority, resolve, reject, enqueuedAt: Date.now() };
                this.queue.push(item);
                this.queue.sort((a, b) => b.priority - a.priority || a.enqueuedAt - b.enqueuedAt);
                this._processNext();
            });
        }

        pause() {
            this.isPaused = true;
        }

        resume() {
            if (this.isPaused) {
                this.isPaused = false;
                this._processNext();
            }
        }

        clear() {
            this.queue = [];
        }

        get size() {
            return this.queue.length;
        }

        async _processNext() {
            if (this.isPaused || this.activeCount >= this.concurrency || this.queue.length === 0) {
                return;
            }

            this.activeCount++;
            const { taskFn, resolve, reject } = this.queue.shift();

            try {
                const result = await taskFn();
                resolve(result);
            } catch (err) {
                const is429 = /429|Too Many Requests/i.test(err?.message || '');
                if (is429) {
                    const backoffTime = 5000 + Math.random() * 2000;
                    console.warn(`[WikiMQueue] HTTP 429 détecté. Pause automatique de ${Math.round(backoffTime)}ms.`);
                    this.pause();
                    setTimeout(() => {
                        this.resume();
                    }, backoffTime);
                }
                reject(err);
            } finally {
                const delay = this.baseDelay + Math.floor(Math.random() * this.jitter);
                setTimeout(() => {
                    this.activeCount--;
                    this._processNext();
                }, delay);
            }
        }
    }

    const defaultQueue = new ResilientTaskQueue({ concurrency: 1, baseDelay: 250, jitter: 150 });

    W.WikiM = W.WikiM || {};
    W.WikiM.services = W.WikiM.services || {};
    W.WikiM.services.queue = defaultQueue;
    W.WikiM.services.ResilientTaskQueue = ResilientTaskQueue;

    // Rétrocompatibilité
    W.wmGlobalQueue = defaultQueue;
    W.ResilientTaskQueue = ResilientTaskQueue;

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
