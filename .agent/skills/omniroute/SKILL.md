---
name: omniroute
description: "AI Gateway and multi-provider proxy management (Groq, Cerebras, OpenRouter, Gemini, Claude, DeepSeek). Covers local proxy configuration, automatic quota failover, cost-aware model routing, and AgentBridge integration."
---

# OmniRoute Skill

## 1. Rôle & Utilité
OmniRoute est une passerelle locale unifiant l'accès à des centaines de fournisseurs de modèles d'IA avec basculement automatique en cas de panne ou d'épuisement de quota (Rate-Limit / Quota Exceeded).

## 2. Démarrage Rapide du Proxy Local
```bash
npx @omniroute/core start --port 8080
```
- Endpoint local unifié : `http://localhost:8080/v1`
- Interface Web de monitoring et dashboard : `http://localhost:8080/dashboard`

## 3. Stratégie de Fallback Automatique
- **Tier 1 (Priorité Vitesse & Gratuité)** : Modèles LPU Groq / Cerebras (Llama 3.3 70B, Qwen 2.5) via les APIs gratuites de `awesome-free-llm-apis`.
- **Tier 2 (Développement Standard)** : Gemini Flash / DeepSeek V3.
- **Tier 3 (Raisonnement Critique)** : Claude 3.5/3.7 Sonnet, Claude Opus (Thinking).
