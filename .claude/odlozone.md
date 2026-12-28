# Odłożone uwagi z recenzji

Zgłoszenia z iloczynem częstości i wagi poniżej 5 (zasada z CLAUDE.md). Kod nieruszany; wracamy, gdy coś w tym miejscu i tak się zmienia.

| Data | Miejsce | Uwaga | Częstość × waga | Gdyby poprawiać |
|---|---|---|---|---|
| 2026-11-15 | `tools/tests/audit.mjs` (B3, podwójne dispose) | Przy trzech kopiach `afterDouble === 0` przejdzie też bez flagi `disposed`; regresję łapie dopiero `afterLast === 1` | 1 × 2 = 2 | Dwie kopie, `x.dispose()` dwa razy, potem `freed === 0`, póki `y` żyje |
| 2026-11-15 | `src/creature.ts` (konstruktor) | Komentarz „the file's mesh stays untouched” jest nieścisły: geometria z pliku jest raz zmieniana przy wliczaniu położenia | 1 × 1 = 1 | Dopisać „apart from the one-time bake” |
| 2026-11-15 | `docs/ARCHITEKTURA.md` (akapit `creature.ts`) | Portrety mają własne parsowanie nie tyle przez osobny renderer, co dlatego, że `freeModel` po obrazku zwolniłby tekstury żywym kopiom w scenie | 1 × 1 = 1 | Poprawić uzasadnienie w zdaniu o portretach |
| 2026-11-15 | `src/main.ts` (`c.onDispose`) | Zamknięcie trzyma sparsowany GLTF w pamięci JS, dopóki ktoś trzyma referencję do zwolnionej kopii (np. osoba adoptująca przez kilka sekund); pamięć grafiki jest zwolniona | 1 × 1 = 1 | `c.onDispose = undefined` po wywołaniu w `dispose()` |
| 2026-12-28 | `src/look.ts`, `src/ambient.ts` (`uTime`) | Czas zawija się po 628 s, więc piana i pyłki przeskakują raz na ok. 10 minut | 2 × 1 = 2 | Okres będący wielokrotnością wszystkich prędkości |
| 2026-12-28 | `src/look.ts` (woda) | Próbki tekstury wewnątrz `if` mają nieokreślone pochodne na granicy; możliwe pojedyncze piksele pod pianą | 1 × 1 = 1 | Wyliczyć próbki przed `if` |
| 2026-12-28 | `tools/models/pack.mjs` | Smok trzyma nieużywaną mapę AO (0,1 MB) | 1 × 1 = 1 | `setOcclusionTexture(null)` i ponowne pakowanie |
| 2026-12-28 | `src/ambient.ts`, `src/main.ts` | Drobne alokacje w każdej klatce (lista lamp, napis zasłony) | 1 × 1 = 1 | Zmienne robocze poza funkcją |
| 2026-12-28 | `src/game.ts` (trasa po dotknięciu) | Opiekun wysłany sprzed kociołka (-5.5, 2.3) do (-5.11, 7.33) staje na (-5.11, 2.64), a do (-5.14, 6.37) dochodzi; tak samo w 3bc97f3 | 2 × 1 = 2 | Zobaczyć trasę w `__go` |
