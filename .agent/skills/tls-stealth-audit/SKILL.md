---
name: tls-stealth-audit
description: "Techniques for auditing and hardening Electron network requests against anti-bot fingerprinting (Cloudflare, Turnstile, JA3/JA4 fingerprinting, HTTP/2 header ordering, and sec-ch-ua consistency)."
---

# TLS Stealth & Anti-Bot Fingerprint Hardening Skill

## 1. Empreinte TLS & JA3/JA4 dans Electron
- Cloudflare et les WAFs analysent l'ordre des ciphers TLS et des extensions lors du TLS Client Hello.
- Dans Electron, utiliser les sessions Chromium natives plutôt que des modules Node.js externes (`axios`, `got`) pour que le handshake TLS reste identique à un vrai navigateur Chrome.

## 2. Cohérence des Headers HTTP/2 & Sec-CH-UA
- Ne jamais envoyer de requêtes sans les Client Hints standards de Chrome :
  ```http
  sec-ch-ua: "Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"
  sec-ch-ua-mobile: ?0
  sec-ch-ua-platform: "Windows"
  sec-fetch-dest: empty
  sec-fetch-mode: cors
  sec-fetch-site: same-origin
  ```
- Vérifier que l'User-Agent configuré correspond exactement à la version Chromium embarquée dans la release Electron.

## 3. Suppression des Traces Electron
- Supprimer ou masquer l'en-tête `X-Requested-With` si injecté par des wrappers webview.
- Désactiver les flags Chromium trahissant l'automatisation : `--disable-blink-features=AutomationControlled`.
