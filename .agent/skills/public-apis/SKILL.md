---
name: public-apis
description: Fast offline searchable catalog of over 1,500+ curated public, free, and open APIs categorized across 50+ topics (Anime, Games, Finance, Security, Geocoding, Machine Learning, Weather, etc.). Use when the user needs a free API, public data source, mock service, or external integration without hunting manually.
---

# Public APIs Catalog & Search Engine

This skill provides instant, local lookup across the official `public-apis/public-apis` dataset without bloating LLM context or making remote HTTP calls.

## How to Search APIs

Execute the fast PowerShell lookup script:

```powershell
& ".\.agent\skills\public-apis\scripts\search-apis.ps1" -Query "<mot_cle>" [-Category "<categorie>"] [-Limit 10]
```

### Supported Categories:
Animals, Anime, Anti-Malware, Art & Design, Authentication, Blockchain, Books, Business, Calendar, Cloud Storage, Continuous Integration, Cryptocurrency, Currency Exchange, Data Validation, Development, Dictionaries, Documents, Email, Entertainment, Environment, Events, Finance, Food & Drink, Games & Comics, Geocoding, Government, Health, Jobs, Machine Learning, Music, News, Open Data, Open Source, Patent, Personality, Phone, Photography, Science & Math, Security, Shopping, Social, Sports, Test Data, Text Analysis, Tracking, Transportation, URL Shorteners, Vehicle, Video, Weather.

### Example Lookups:
- `.\search-apis.ps1 -Query "crypto"`
- `.\search-apis.ps1 -Category "Games" -Limit 5`
- `.\search-apis.ps1 -Query "weather" -Limit 5`
