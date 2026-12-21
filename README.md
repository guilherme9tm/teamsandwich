# Team Sandwich — Catálogo de cartas

## Preços e navegação móvel · 21/12/2026

Magic, Pokémon, Yu-Gi-Oh! e One Piece usam o mesmo comparador de lojas em CAD. As ofertas vêm das lojas selecionadas, com condição, acabamento, disponibilidade e horário quando informados. A ordenação por preço ocorre por página. O botão para ordenar as cartas carregadas reúne as páginas já obtidas. Referências de mercado ficam separadas das cotações de varejo.

Use `npm start` para disponibilizar a API de preços. Consulte a [auditoria de preços e mobile](AUDITORIA_PRECIFICACAO_MOBILE.md), a [configuração e validação com Playwright](docs/Setup.md) e a [arquitetura](docs/Architecture.md).

## Cadastro, login e Meus Decks

Cadastre-se com e-mail e senha e entre pelo **Login**. Contas, decks e wishlist usam o mesmo Supabase. Execute a [configuração das listas por conta](docs/ListasDaConta.md) para ativar a persistência na nuvem; a [configuração de autenticação](docs/Autenticacao.md) continua necessária. Decks locais antigos podem ser copiados após confirmação.

## Atualização TCG — 18/11/2026

O projeto mantém HTML/CSS/JavaScript puro e agora inclui catálogo automático Magic/Pokémon, preços identificados por impressão/moeda, cinco idiomas, 14 ciclos de terrenos e a página `competitive.html` com torneios, decklists e análise de frequência.

```powershell
npm ci
npm start
```

Abra `http://127.0.0.1:5500`. Para torneios Magic, configure `TOPDECK_API_KEY` em `.env` usando `.env.example`; a chave permanece no servidor. Catálogos e torneios Pokémon públicos funcionam sem chave. Node 22.13+ (24 recomendado); sem banco local e sem build; contas e listas usam Supabase gerenciado.

Execute `npm run check` e `npm test` localmente. A verificação opcional `npm run test:live` usa serviços públicos. O roteiro visual separado cobre Chrome e WebKit com dados simulados. A validação autenticada da TopDeck depende de chave própria.

Documentação atual: [Arquitetura](docs/Architecture.md), [Fontes](docs/DataSources.md), [Funcionalidades](docs/Features.md), [Execução](docs/Setup.md) e [Alterações/limitações](docs/Changes.md). As seções originais abaixo são mantidas como histórico da versão anterior; os documentos novos descrevem o estado atual.

Ce projet est une application web moderne et performante permettant de rechercher des cartes Magic: The Gathering (MTG), de charger des collections entières de sets ou d'importer des listes de cartes depuis un fichier texte, puis de comparer leurs prix et d'accéder directement aux liens de recherche de diverses boutiques de jeux spécialisées.

##  Fonctionnalités principales

- **Recherche de cartes** : Recherche instantanée par nom exact ou partiel via l'API Scryfall.
- **Comparateur de boutiques** : Liens directs et logos de nombreuses boutiques de cartes et de jeux (Face to Face, Levalet, Secret Desk, Cardhoarder, Gamekeeper, Expedition, TCGPlayer, MTGTop8, etc.).
- **Chargement de collections (Sets)** : Permet de lister toutes les cartes associées à un set de cartes spécifique.
- **Importation de fichiers** : Importez une liste de cartes depuis un fichier `.txt` pour charger et comparer les cartes à la volée.
- **Pagination dynamique** : Filtre d'affichage flexible par multiples de 15 cartes (15, 30, 45, 60, 75 ou "Toutes").
- **Détails de carte isolés** : Système d'extension propre ("Afficher plus") qui n'impacte que la carte cliquée sans étirer les autres éléments de la grille.
- **Interface responsive & Moderne** : Design soigné avec menu latéral type hamburger, effets de verre (glassmorphism), transitions fluides et mode sombre natif.

## Technologies utilisées

- **HTML5** : Structure sémantique de l'application.
- **CSS3 (Vanilla)** : Design system complet et sur mesure, sans framework externe, garantissant une légèreté maximale et des animations fluides.
- **JavaScript (ES6+)** : Logique applicative, gestion du routage par URL, manipulation du DOM et intégration des API.
- **Scryfall API** : API REST publique utilisée pour récupérer les données de cartes en temps réel.
- **Google Fonts** : Intégration de la police d'écriture moderne *Inter*.

##  Structure du projet

Le projet est organisé de manière professionnelle pour séparer proprement le code source, les styles et les ressources multimédias :

```
teamsandwich/
├── assets/
│   ├── icons/
│   │   └── favicon.ico          # Icône du site dans l'onglet du navigateur
│   └── images/
│       └── IMG_6262.jpg         # Logo officiel de Team Sandwich
├── css/
│   ├── card.css                 # Styles spécifiques pour la page de résultats
│   └── styles.css               # Design system et styles globaux
├── js/
│   ├── card.js                  # Logique de la page de résultats (fetch, pagination, expansion)
│   └── script.js                # Logique de la page d'accueil (menu, redirections, import de fichier)
├── card.html                    # Page dédiée à l'affichage des résultats de recherche
├── index.html                   # Page d'accueil principale
└── README.md                    # Documentation du projet (ce fichier)
```

##  Comment exécuter le projet localement

1. Cloner ou télécharger ce dépôt dans le répertoire de votre choix.
2. Lancez un serveur de développement local (par exemple avec l'extension **Live Server** sur VS Code, ou avec `python -m http.server 5500` dans votre terminal).
3. Ouvrez votre navigateur à l'adresse `http://localhost:5500` pour accéder à l'application.

## Améliorations du frontend

Le site reste entièrement statique, sans backend ni installation de dépendances. Les résultats apparaissent dès la première page et les pages suivantes sont chargées sur demande. Les imports regroupent les quantités et chargent le Sideboard séparément. Les détails proposent une galerie d'arts/éditions ainsi que les informations de sérialisation disponibles.

`js/card-data.js` centralise les appels Scryfall, le cache, les limites de concurrence et la normalisation. `js/deck-import.js` analyse les listes; `js/card-search.js` gère le chargement progressif; `js/card-arts.js` gère la galerie. Les libellés sont disponibles en français et en anglais.

L'accès à Meus Decks vérifie désormais le mot de passe général du prototype dans le navigateur. Ce verrou local ne remplace pas une authentification serveur ; voir [Meus Decks](docs/MeusDecks.md).

La [couverture des exigences](docs/melhorias.md) ainsi que la [recherche de sources pour les autres TCGs](docs/fontes-tcg.md) sont documentées en portugais.
