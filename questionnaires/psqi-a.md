---
slug: psqi-a
title: Pittsburgh Sleep Quality Index-A (PSQI-A)
description: Germain et al. (2005). Traduzione italiana a cura di L. Palagini (2016).
---
Per favore risponda alle seguenti domande che riguardano il suo sonno. Si riferiscono al mese passato e la preghiamo di includere qualsiasi osservazione proveniente dal suo compagno di letto.

@scale freq
0 = Mai durante il mese passato
1 = Meno di una volta a settimana
2 = Una o due volte a settimana
3 = Tre o più volte a settimana

@scale livello
0 = Nessuno
1 = Un po'
2 = Moderati
3 = Gravi

@section 1. Nel mese passato quante volte ha avuto problemi di sonno in seguito a uno o più dei seguenti disturbi
1a. [freq] Sentivo delle vampate di caldo
1b. [freq] Mi sentivo nervoso in generale
1c. [freq] Mi venivano in mente esperienze traumatiche o avevo degli incubi
1d. [freq] Facevo brutti sogni non correlati ai ricordi traumatici
1e. [freq] Durante la notte avevo degli episodi in cui urlavo o di terrore, mentre non ero ancora completamente sveglio
1f. [freq] Ho avuto degli episodi in cui ho messo in atto il contenuto dei sogni mentre dormivo. Per esempio ho iniziato a tirare calci, pugni, a correre o a urlare

@section 2. Se durante la notte ha gli incubi o ricordi dell'evento traumatico (domanda c)
2a. [livello optional] Che livelli d'ansia sente mentre ha gli incubi o ricorda l'evento traumatico?
2b. [livello optional] Che livelli di rabbia sente mentre ha gli incubi o ricorda l'evento traumatico?
2c. [choice optional] In che parte della notte avvengono gli incubi o i ricordi traumatici?
   - 1 = Nella prima parte della notte
   - 2 = Nel mezzo della notte
   - 3 = Al mattino presto
   - 4 = Può capitare in qualsiasi parte della notte

@score totale = sum(1a-1f)
