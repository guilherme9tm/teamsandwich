# Auditoria de precificação e experiência móvel

**Team Sandwich · 21/12/2026 · revisão inicial `f0c8d9e`**

O trabalho abrangeu as oito páginas HTML, seis folhas de estilo, quatro catálogos, o servidor Node, os adaptadores de dados, as listas e os testes. A árvore de trabalho estava limpa no início. A revisão preservou JavaScript puro, a autenticação, a integração com o Supabase, os dados de usuários e o arquivo `.env`. Não houve alteração de esquema, instalação de dependência de produção ou deploy.

## Resultados medidos

| Verificação | Antes | Depois |
| --- | ---: | ---: |
| `npm run check` | 65 arquivos JS, referências HTML válidas | 74 arquivos JS, referências HTML válidas |
| `npm test` | 198 de 198 | 224 de 224 |
| Pedidos externos simulados para uma carta e uma loja selecionada | 16 em 8 domínios | 2 em 1 domínio |
| Pedidos do navegador para quatro impressões diferentes | 4 | 4 |
| Pedidos extras ao ordenar, filtrar condição e acabamento e expandir lojas | Fluxo completo indisponível | 0 |
| Altura do cabeçalho a 320 px, nos dois motores | 195 px | 113 px |
| Altura alocada / conteúdo das lojas a 320 px, Chrome | 600 / 2.236 px | 2.392 / 2.392 px |
| Altura alocada / conteúdo das lojas a 320 px, WebKit | 600 / 2.234 px | 2.406 / 2.406 px |
| Alertas do roteiro visual, Chrome / WebKit | 18 / 18 | 0 / 0 |

**Método do ensaio de rede.** Três chamadas simultâneas a `createStorePrices` e outra após a conclusão, para Sol Ring, Commander, CMD 261, com `stores: ['401games']`. O transporte injetado contou os pedidos e retornou buscas vazias válidas. Antes, a seleção era ignorada. Depois, só as duas formas de busca da loja selecionada foram necessárias. A redução de **87,5%** mede esse cenário reproduzível. Ela não estima a latência em produção, a economia com todas as lojas marcadas ou o custo de baixar variantes reais.

**Método visual.** O teste mede o retângulo do cabeçalho, a largura do documento, o conteúdo dos componentes, as linhas ocupadas por preços e o acesso à última loja. A altura da seção corresponde ao espaço que ela ocupa dentro do menu rolável. Os alertas contam ocorrências por estado, incluindo a repetição de um mesmo valor quebrado em várias telas. Os passos após a correção também exercitam controles que não existiam na revisão inicial.

| Antes, Chrome | Depois, Chrome |
| --- | --- |
| ![Catálogo anterior em 320 × 568](docs/auditoria/antes-320.png) | ![Catálogo atualizado em 320 × 568](docs/auditoria/depois-320.png) |
| **Filtros compartilhados** | **Preços no WebKit** |
| ![Seleção de condição e acabamento](docs/auditoria/filtros-320.png) | ![Preços em tela estreita](docs/auditoria/precos-webkit-320.png) |

As imagens de teste são ilustrativas. A interface executada é a do projeto. O roteiro substitui imagens, catálogos, cotações, sessão e biblioteca por dados determinísticos.

## Problemas, causas e correções

| Gravidade | Problema observado ou reproduzido | Causa | Correção e arquivos principais |
| --- | --- | --- | --- |
| Crítica | Uma variante removida ou esgotada continuava disponível | A busca e os detalhes eram acumulados sem substituir o inventário do produto | O registro de ofertas substitui variantes, faixa e anúncio daquele produto ao receber detalhes completos. Detalhe em cache anterior à busca não prevalece. `server/store-inventory.js`, `store-prices.js`, `store-transport.js` |
| Crítica | Outra impressão, jogo ou arte podia ganhar pelo menor preço | Tags numéricas, nomes próximos e números conflitantes passavam por regras distintas | Validação comum de nome, jogo, coleção, código, número, raridade, arte, idioma e campos explícitos. Códigos conflitantes no título invalidam o resultado mesmo com tag correta. `server/store-matching.js`, `store-links.js`, `store-collections.js` |
| Alta | Valores inválidos pareciam preços ou mudavam de escala | Coerção numérica e contratos diferentes entre endpoints | Centavos inteiros positivos no varejo. Busca e coleção usam decimais. Produto Ajax usa centavos. Valores ausentes, espaços, booleanos e moedas divergentes são rejeitados. `js/offer-model.js`, `server/store-inventory.js` |
| Alta | Produtos danificados ou variantes incompatíveis eram comparados sem contexto | A escolha se baseava no menor número e faltavam atributos visíveis | Prioridade de impressão, atributos e estoque. Filtros de condição e acabamento em sessão por jogo. A interface identifica edição aproximada, faixa, indisponibilidade e consulta parcial. `js/store-prices.js`, `js/card-detail.js`, `js/locales.js` |
| Alta | Cache aparentava uma verificação nova, inclusive após navegar | A geração de um resultado reiniciava a validade de respostas reaproveitadas | Cada linha mantém a coleta original. O agregado usa o horário mais antigo, tem prazo absoluto e é separado por impressão, variante e lojas. A página remove valor e link vencidos sem nova consulta automática. `server/store-prices.js`, `js/store-prices.js`, `server/pokemon-data.js`, `js/provider-client.js` |
| Alta | Lojas desmarcadas eram consultadas e falhas afetavam o conjunto | Seleção ausente no servidor, filas e cancelamento incompletos | IDs validados no diretório local, compartilhamento por consulta e por URL, prazo por requisição e por carta, pausa por origem, nova tentativa limitada, cancelamento do último assinante e progresso NDJSON. `server.js`, `server/store-search.js`, `store-transport.js`, `store-subscribe.js` |
| Alta | A ordem remota em USD não correspondia aos valores CAD | A Scryfall escolhia páginas por preço de referência | Ordem remota estável por nome no catálogo. Ordenação CAD local em centavos com empates estáveis, ausentes no fim, deduplicação de IDs e reagrupamento explícito das cartas carregadas. `js/card-data.js`, `card-search.js`, `card.js` |
| Alta | Preços de mercado, conversão e cópias sem cobertura podiam confundir o subtotal | Identidade e acabamento incompletos, uso de ponto flutuante e cobertura implícita | Câmbio datado, cálculo decimal exato e arredondamento por unidade, quantidades e sideboard separados, subtotal e contagem de cobertura. `js/prices.js`, `deck-import.js`, `my-decks.js`, `competitive.js`, `wishlist.js` |
| Alta | Lojas cortadas, seletor desequilibrado, preço quebrado e filtros ausentes | Altura fixa de 600 px, cabeçalho alto, regras de quebra e dois grupos de controles | Rolagem do menu completo, cabeçalho compacto, ações de toque, preço indivisível, grade de duas colunas quando legível e mesmos controles movidos para o diálogo. `js/common.js`, `js/card.js`, HTML e CSS |
| Média | Área competitiva e modais excediam o espaço em telas estreitas ou na horizontal | Tamanhos mínimos maiores que o espaço útil, limites de altura e foco inconsistentes | Grades flexíveis, limites com `dvh`, áreas seguras, rolagem interna, Escape e restauração de foco. `css/expansion.css`, `styles.css`, `my-decks.css`, `card-stack.css` |
| Média | Código duplicado e atualizações repetidas na página Pokémon | Marcação de login antiga, renderizações sem uso e consultas antes do enriquecimento da impressão | Remoção de blocos sem referência e dos controles duplicados. Dois consumidores de detalhes liberam a consulta por carta e respeitam interrupção e troca de página. `js/card.js`, `card-detail.js`, `common.js`, HTML |

## Como interpretar os preços

1. O catálogo normaliza o jogo e a impressão. O navegador envia os IDs das lojas selecionadas com provedor compatível. Origens vêm exclusivamente de `data/stores.json`. Sem seleção, nenhuma loja é consultada.
2. A busca confirma o produto pelo contexto da carta. Um número solto em tag, um ano ou o denominador de uma fração não provam o número de colecionador. Uma edição sem evidência suficiente para identificar a impressão aparece como aproximada quando a correspondência de edição é permitida.
3. As ofertas carregam os campos conhecidos de identidade, produto, variante, origem, horário, estoque, moeda e preço em centavos. Um atributo desconhecido permanece sem informação. Um preço uniforme de produto pode não ter ID de variante. O link direto usa a origem cadastrada e acrescenta `?variant=` quando há ID.
4. Uma lista coerente de detalhes substitui a busca. Uma lista vazia com produto explicitamente esgotado encerra a disponibilidade. Uma lista vazia com produto disponível, variantes inválidas ou o limite de 250 linhas não comprovam remoção total. A aplicação preserva o que ainda pôde confirmar e informa a falha. Cada quadro NDJSON é uma fotografia completa do estado naquele instante.
5. Nas lojas selecionadas, só ofertas CAD disponíveis e compatíveis entram na ordenação. Impressão exata precede edição aproximada entre as disponíveis. Sem filtro específico, o menor valor pode ser de outra condição, que fica identificada. Com filtro, atributo desconhecido não satisfaz a escolha. Faixas, ausência de preço, esgotados e referências de mercado ficam fora do cálculo.
6. As condições distinguem NM, LP, SP, MP, HP e DMG, além de PL quando a loja usa essa classificação. Os acabamentos incluem normal, foil, etched foil, holo e reverse holo. Arte alternativa, parallel, manga, promo, primeira edição e unlimited são tratados como características próprias quando identificáveis. Algumas lojas omitem essas informações.
7. Início, catálogo, detalhes e galeria usam ofertas de varejo. Wishlist, Meus Decks e listas importadas usam referências ou estimativas identificadas. Resultados de torneios publicados não recebem valores de compra históricos inventados. Em importações, `*F*` e `*E*` preservam o acabamento. Cópias sem preço ou ainda não carregadas entram no denominador.
8. O Bank of Canada fornece USD/CAD e EUR/CAD. A taxa precisa ser positiva e datada, sem data futura e com até sete dias. A conversão multiplica dígitos decimais com inteiros e arredonda meio centavo para cima uma vez por unidade antes de multiplicar a quantidade. Sem taxa válida, a referência conserva a moeda original e fica fora do subtotal CAD. TIX é digital. O zero explícito de referência Scryfall é preservado, sem criar zero para ausência de dados ou estoque de varejo.

## Limites operacionais

O servidor mantém até 300 resultados, 1.200 respostas compactas e 30 coletas distintas em andamento por processo. O navegador executa até seis consultas em paralelo, prioriza as cartas visíveis e mantém uma fila para o restante da página. A galeria de impressões usa observação de visibilidade. O cache de sessão de preços tem limite de 300 registros e cerca de um milhão de caracteres. Os limites são por processo ou sessão, sem coordenação entre réplicas.

Os padrões são 10 minutos para ofertas, 1 minuto para buscas e vazios, 15 segundos para falhas transitórias, 8 segundos por tentativa, 25 segundos por coleta e uma nova tentativa transitória com espera exponencial e variação aleatória. Cada domínio admite até três pedidos simultâneos com inícios espaçados por 500 ms. Um bloqueio ou `Retry-After` suspende a origem afetada. Esses limites são controles locais conservadores. Não houve teste de carga para determinar a cota máxima de cada loja. Veja [variáveis e reprodução](docs/Setup.md).

**Ordenação.** A página é reordenada depois da coleta sem deslocar cartas para outra página. O usuário pode reunir as páginas já carregadas com uma ação explícita. Essa ordenação usa os preços disponíveis naquele instante. Não há garantia de ordem global sobre resultados ainda não baixados. Essa escolha evita varrer o catálogo inteiro por padrão.

## Verificações reais das fontes públicas

### Lojas com preço

O roteiro [audit-sources.js](scripts/audit-sources.js) fez consultas de leitura com tempo limitado, sem credenciais de clientes. O ensaio de formato inspecionou um produto da busca. Um segundo ensaio usou o fluxo real de `createStorePrices` com Pikachu, 151, `sv03.5-025`, Common, inglês, sem novas tentativas. A primeira resposta que exemplifica o formato pode pertencer a outra impressão. Somente o segundo ensaio fornece os resultados de correspondência na última coluna.

Todas as nove buscas preditivas responderam HTTP 200 e informaram CAD. Em oito lojas foi possível abrir um produto Ajax com ID e identificador de URL coincidentes, preços inteiros e estoque booleano. A coluna “Variantes” descreve apenas o produto sondado. O fluxo completo pode consultar mais de um produto.

| Loja | Busca e identificação | Variantes no detalhe sondado | Resultado da comparação com a carta solicitada |
| --- | --- | ---: | --- |
| Face to Face Games | Nome e código sem ponto, `sv035-025` | 2 | Dois produtos esgotados |
| Silver Goblin | Nome, 151 e número, com número curto na alternativa | 5 | Dois produtos esgotados |
| 401 Games | Número 025/165, produto separado por acabamento | 3 | 6 variantes, 2 em estoque. SP normal a CAD 0,60 e NM reverse holo a CAD 1,50 |
| Card Brawlers | Número e nome completo da coleção | 10 | 10 variantes, 1 em estoque. NM reverse holo a CAD 1,15 |
| Local Legends | Duas consultas limitadas por nome e número | — | Nenhum produto elegível na amostra. Detalhe individual sem validação real |
| House of Cards | Número e edição, com produto especial entre os resultados | 5 | A versão Costco foi excluída. Um produto compatível esgotado |
| Deck Out Gaming | Número, coleção e sufixo de acabamento | 4 | 8 variantes, 2 em estoque. NM a CAD 0,59 sem acabamento reconhecido e NM reverse holo a CAD 1,39 |
| The Mythic Store, cadastrada como Boutique Mythic | Número e edição por extenso | 10 | Um produto esgotado |
| Alt F4 | Duas consultas, incluindo o número curto | 1 | Pikachu ex 053/128 foi descartado por identidade divergente |

O ensaio encontrou **24 variantes com preço e 5 disponíveis**. Valores e estoque descrevem aquela coleta e podem mudar a qualquer momento. Frete e impostos ficam fora da comparação. A leitura de um produto não garante acesso ao checkout ou validação de todas as combinações de jogo, coleção e loja.

A [busca preditiva Shopify](https://shopify.dev/docs/api/ajax/reference/predictive-search) usa `q`, tipo produto, até dez resultados, campos de título, tags e título de variante e inclui esgotados. O servidor tenta até duas formas de busca inicial, verifica até três produtos candidatos por loja e pode pesquisar condições de forma limitada para feeds legados sem ID. A [API Ajax de produto](https://shopify.dev/docs/api/ajax/reference/product) fornece os detalhes por identificador da URL. A moeda deve vir da resposta, de `cart_currency` ou do [carrinho Ajax](https://shopify.dev/docs/api/ajax/reference/cart). Nenhum cookie pessoal é necessário. Nas coleções suportadas, a leitura compartilhada limita-se a cinco páginas de 250 produtos e a doze coleções em memória.

### Diretório completo

O [registro de saúde](data/store-health.json) foi atualizado com a sondagem de 21/12/2026 às 03h17 UTC. Das 48 entradas, 30 têm algum destino configurado e 18 não têm URL. Os 71 destinos por jogo resultaram em **59 respostas 200, 7 respostas 403 e 5 respostas 404**. Entraram três destinos de One Piece com HTTP 200. O traço indica ausência de URL verificada naquele jogo.

O status comprova apenas a resposta à consulta do diretório. Um 200 não valida preço, estoque ou equivalência de impressão. “Link” indica ausência de integração de cotação. Os cadastros sem endereço foram preservados. Não houve tentativa de contornar bloqueios.

| Cadastro | Magic | Pokémon | Yu-Gi-Oh! | One Piece | Uso |
| --- | ---: | ---: | ---: | ---: | --- |
| Face to Face Games | 200 | 200 | 200 | — | Shopify |
| Le Valet d'Coeur | 200 | 200 | 200 | — | Link |
| Secret Desk | 200 | 200 | — | — | Link |
| Cardhoarder | 403 | — | — | — | Referência |
| Gamekeeper | 200 | 200 | 200 | — | Link |
| Expedition | 200 | 200 | 200 | — | Link |
| TCGPlayer | 200 | 200 | — | — | Referência |
| MTGTop8 | 200 | — | — | — | Referência |
| Silver Goblin | 200 | 200 | — | — | Shopify |
| Alt F4 | 200 | 200 | — | — | Shopify |
| Three Kings Loot | 200 | 200 | 200 | — | Link |
| Boutique Mythic | 200 | 200 | — | — | Shopify |
| Wizard Tower | 200 | 200 | — | — | Link |
| Chez Geeks | 404 | 404 | — | — | Link |
| Miraj Trading | — | — | — | — | Sem URL |
| Carta Magica | 404 | 404 | 404 | — | Link |
| Card Brawlers | 200 | 200 | 200 | 200 | Shopify |
| Storybook TCG | 200 | 200 | — | — | Link |
| 401 Games | 200 | 200 | 200 | 200 | Shopify |
| A&C Games | — | — | — | — | Sem URL |
| Meeplemart | — | — | — | — | Sem URL |
| Mintink Trading Cards | 200 | 200 | — | — | Link |
| Empire Trading | — | — | — | — | Sem URL |
| Hobbiesville | 200 | 200 | — | — | Link |
| Danireon Cards & Games | — | 200 | — | — | Link |
| King Card Canada | — | 200 | — | — | Link |
| Doe's Cards | — | 200 | — | — | Link |
| OMG Games | 200 | 200 | 200 | 200 | Link |
| Local Legends Cards & Collectibles | 200 | 200 | 200 | 200 | Shopify |
| Deck Out Gaming | — | 200 | — | — | Shopify |
| Canada Card World | 403 | 403 | 403 | — | Link |
| Zephyr Epic | 403 | 403 | 403 | — | Link |
| Pastime Sports & Games | — | — | — | — | Sem URL |
| House of Cards | 200 | 200 | — | — | Shopify |
| Infinity Cards | — | — | — | — | Sem URL |
| Magic Stronghold | — | — | — | — | Sem URL |
| Yellow Jacket Comics | — | — | — | — | Sem URL |
| Sentry Box | 200 | 200 | 200 | — | Link |
| ShoeBox Games & Cafe | — | — | — | — | Sem URL |
| First Player | — | — | — | — | Sem URL |
| Eastridge Sports Cards & Games | — | — | — | — | Sem URL |
| Phoenix Comics & Games | — | — | — | — | Sem URL |
| 203 Collectibles | — | — | — | — | Sem URL |
| Taps Games | — | — | — | — | Sem URL |
| Comic Readers | — | — | — | — | Sem URL |
| HFX Games | — | — | — | — | Sem URL |
| Red Claw Gaming | — | — | — | — | Sem URL |
| The Deck Box Halifax | — | — | — | — | Sem URL |

### Catálogos, câmbio e competitivo

| Serviço | Verificação e limite |
| --- | --- |
| Scryfall | O teste público percorreu os 14 ciclos de terrenos. Preços por impressão e acabamento são referências, sem influência na ordem remota por valor. |
| TCGdex | Busca paginada, detalhe, exclusão de Pocket e mapeamento de impressão com três registros de preço verificados. A associação de IDs de variante e mercado é obrigatória. |
| YGOPRODeck | HTTP 200 para a carta 46986414 com 59 entradas de impressão. Valor geral não comprova o preço de uma edição específica. |
| OPTCG API | HTTP 200 para OP-01 com 154 linhas com arte e preço de mercado. Identificadores de arte diferentes não compartilham preço. |
| TCGplayer e Cardmarket | Verificação indireta pelos dados associados nos provedores. Não houve acesso a APIs privadas nem validação bilateral dos valores de cada mercado. |
| Bank of Canada | A [API Valet](https://www.bankofcanada.ca/valet/docs) retornou HTTP 200 com a observação de 18/12/2026 para USD e EUR. |
| Limitless | A verificação pública encontrou 24 torneios recentes e 155 classificações no evento amostrado. |
| TopDeck e Supabase | A validação autenticada em produção ficou fora da execução. Os fluxos de conta e biblioteca foram exercitados com respostas simuladas. |

## Testes e revisão

A execução usou Node.js 24.11.1 e npm 11.4.2. A lógica foi exercitada com `node:test`, fixtures, relógios controlados e jsdom. A responsividade foi testada separadamente em navegadores reais. O roteiro de rede pública não participa dos testes determinísticos.

- `npm run check` e `npm test` passaram antes e depois. A suíte ganhou 26 testes. Não houve testes ignorados ou cancelados na execução final.
- `node --test tests/store-inventory.test.js tests/pricing-resilience.test.js tests/prices.test.js` passou nos 28 casos. Inclui a reconciliação por produto, variantes ausentes, estoque contraditório, duplicatas, unidades, valores malformados, moeda, identidade nos quatro jogos, condições, acabamentos, arte, timestamps, cancelamento e cobertura de decks.
- A suíte completa exercita também HTTP 403, 404, 429, 500 e 503, timeout, conexão interrompida, falha conjunta, interrupção de NDJSON, troca das lojas, navegação durante a coleta, links, filtros, expiração com a página aberta, reordenação, empates e paginação. Dois testes adicionais verificam a expiração sem tráfego automático e o subtotal do arquivo antes e depois de carregar o sideboard foil.
- As expectativas anteriores que exigiam ordem USD da Scryfall ou conversão sem taxa foram revisadas conforme os requisitos. As fixtures de varejo passaram a fornecer centavos próprios, com ordem diferente dos valores USD. A verificação de links Pokémon espera a resolução da impressão e a chegada da cotação, mantendo as exigências de preço, estoque e destino.
- `npm run test:live` passou nas integrações públicas cobertas. `node scripts/audit-sources.js` e a verificação dos links foram executados à parte. Não foram enviados pedidos de compra.
- `node scripts/browser-check.js` executou Chrome 159.0.8154.110 e WebKit 27.2 em 320×568, 360×800, 375×667, 390×844, 412×915, 430×932, 768×1024, 1024×768, 1366×768, 1920×1080 e 568×320. A distribuição de idiomas alternou português, inglês, francês, espanhol e alemão.
- As medições cobrem o catálogo, menu, coleções, início, detalhes e galeria, competitivo, wishlist, Meus Decks, importação, login e recuperação. O roteiro exercita preço ascendente e descendente, condição, acabamento, expansão, link da variante, Escape e retorno de foco. A busca e a troca entre os quatro jogos foram exercitadas também em 320×568, 1024×768 e 568×320. O roteiro final não registrou erros de console ou exceções de página.
- Capturas e métricas completas ficaram em `.preview/audit/before` e `.preview/audit/after` na máquina local. Quatro imagens representativas acompanham este arquivo em [docs/auditoria](docs/auditoria). A [documentação de execução](docs/Setup.md) explica como repetir os testes.
- Revisão de alterações com `git diff`, `git status` e `git diff --check`. Autenticação, persistência, recuperação de senha, navegação, importação, galerias, filtros e competitivo continuam cobertos pelos testes. A validação não equivale a uma prova de ausência de defeitos em todos os aparelhos.

## Arquivos alterados ou criados

| Área | Arquivos |
| --- | --- |
| Entrada e diretório | `server.js`, `data/stores.json`, `data/store-health.json` |
| Servidor em `server/` | `store-prices.js`, `store-inventory.js`, `store-matching.js`, `store-transport.js`, `store-subscribe.js`, `store-search.js`, `store-links.js`, `store-collections.js`, `pokemon-data.js` |
| Preço e provedores em `js/` | `offer-model.js`, `store-prices.js`, `prices.js`, `card-data.js`, `provider-client.js`, `pokemon-provider.js`, `yugioh-provider.js`, `onepiece-provider.js` |
| Interface em `js/` | `common.js`, `locales.js`, `script.js`, `card.js`, `card-search.js`, `card-detail.js`, `card-arts.js`, `competitive.js`, `deck-import.js`, `my-decks.js`, `wishlist.js` |
| Páginas | `index.html`, `card.html`, `card-detail.html`, `competitive.html`, `my-decks.html`, `wishlist.html`, `login.html`, `reset-password.html` |
| Estilos em `css/` | `styles.css`, `expansion.css`, `card.css`, `card-detail.css`, `my-decks.css`, `card-stack.css` |
| Testes em `tests/` | `card-data.test.js`, `pages.test.js`, `prices.test.js`, `pricing-resilience.test.js`, `store-inventory.test.js`, `store-loading.test.js`, `store-prices.test.js`, `store-recovery.test.js` |
| Verificações e documentação | `scripts/audit-sources.js`, `scripts/browser-check.js`, `README.md`, `docs/Architecture.md`, `docs/DataSources.md`, `docs/Features.md`, `docs/Setup.md`, `docs/auditoria/*.png` e este relatório |

## Dependências externas e risco residual

- Cardhoarder, Canada Card World e Zephyr Epic recusaram as consultas automatizadas. Chez Geeks e Carta Magica devolveram 404. Uma nova URL oficial ou a permissão da origem é necessária para confirmar esses destinos. A resposta de bloqueio não comprova que a loja esteja fechada.
- As lojas podem mudar o formato do título, ocultar condições, limitar a busca ou omitir variantes. O comparador prefere deixar uma oferta de fora quando há conflito de identidade. A disponibilidade final depende da loja e pode mudar durante o prazo de cache.
- Os navegadores usaram dimensões simuladas, com respostas de rede controladas. Os testes não cobrem cada aparelho físico, teclado virtual, versão de Safari ou combinação possível de idioma e tamanho. A confirmação de contas reais e de torneios TopDeck exige ambiente autorizado com credenciais próprias.
