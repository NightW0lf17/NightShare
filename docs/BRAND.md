# Identidade visual NightShare

O NightShare identifica transmissões privadas de tela e áudio. O desenho concentra a marca em um símbolo compacto, com contornos diretos e uma única cor de destaque. Na interface, o estado da transmissão e os controles têm prioridade sobre a marca.

## Símbolo e assinaturas

O símbolo nasce em uma grade de 32 × 32 unidades. Dois traços verticais e uma diagonal formam o N. O segmento superior direito se separa em um ponto, como um dado em trânsito. O bloco arredondado evoca a moldura de uma tela. O traço do N tem 3 unidades e o ponto tem raio de 1,7.

| Arquivo original | Aplicação |
| --- | --- |
| [symbol.svg](../src/brand/symbol.svg) | Símbolo colorido para favicon, cabeçalho e ícones do navegador. |
| [wordmark-dark.svg](../src/brand/wordmark-dark.svg) | Assinatura horizontal para fundos escuros. |
| [wordmark-light.svg](../src/brand/wordmark-light.svg) | Assinatura horizontal para fundos claros. |
| [monochrome.svg](../src/brand/monochrome.svg) | Símbolo de uma cor. Use inline com a cor do texto ou fixe a tinta na exportação. |

No produto, a assinatura horizontal usa o SVG e o nome em texto HTML, com a mesma fonte da interface. Isso mantém o nome selecionável e legível em leitores de tela. Para materiais externos, os arquivos horizontais incluem o nome no SVG. O símbolo sozinho funciona a partir de 16 px. Use a assinatura horizontal a partir de 24 px de altura. Reserve pelo menos um quarto da altura do símbolo como área livre em aplicações externas.

Os PNGs em [public/brand](../public/brand) derivam do símbolo de 32 unidades. A extensão usa as exportações transparentes de 16, 32, 48 e 128 px. No Apple Touch Icon de 180 px, o fundo ocupa toda a imagem e o sistema aplica a máscara do dispositivo.

Evite esticar ou inclinar o símbolo, alterar a posição do ponto, recortar o fundo, trocar a cor sem verificar contraste ou aplicar sombra e contorno ao N. Preserve a assinatura escura e a assinatura clara sobre fundos que mantenham legível o nome.

## Cores

Os valores aplicados ficam em [src/design.css](../src/design.css). O popup usa o tema escuro. O espectador segue a preferência claro, escuro ou sistema.

| Papel | Escuro | Claro |
| --- | --- | --- |
| Fundo | #0D0D12 | #F5F5F7 |
| Painel | #14141B | #FFFFFF |
| Superfície | #1C1C26 | #EDEDF2 |
| Superfície elevada | #252532 | #E5E5ED |
| Borda de estrutura | #30303D | #DADAE3 |
| Contorno de controles | #696979 | #858592 |
| Roxo principal | #8B5CF6 | #7C3AED |
| Roxo de interação | #7C3AED | #6D28D9 |
| Destaque e foco | #C4B5FD | #6327BC |
| Texto | #F4F4F5 | #18181B |
| Texto secundário | #A1A1AA | #62626E |
| Sucesso | #22C55E | #16A34A |
| Alerta | #F59E0B | #B45309 |
| Erro | #EF4444 | #DC2626 |

Ações primárias usam texto escuro sobre roxo no tema escuro e branco sobre roxo no tema claro. A cor auxiliar clara foi escurecida para facilitar a leitura em superfícies. Estados de conexão e erro usam variantes de tinta de maior contraste e rótulos explícitos. A barra sobre o vídeo usa uma superfície escura em ambos os temas para manter a leitura sobre imagens claras ou escuras.

## Tipografia, ícones e espaçamento

A pilha local usa **system-ui**, com as fontes do dispositivo como alternativas. Títulos compactos usam 1,5 rem, texto geral usa 1 rem, rótulos e botões usam aproximadamente 0,875 rem e notas usam 0,75 rem. Duração, bitrate, FPS e métricas de conexão usam algarismos tabulares.

A biblioteca [src/icons.svg](../src/icons.svg) usa grade 24 × 24, traço de 1,65 e cantos arredondados. Use ícones em 16–20 px na interface e aumente a área clicável independentemente do desenho. Ícones redundantes com texto ficam fora da árvore acessível. Botões sem texto recebem nome acessível e tooltip.

O espaçamento segue 4, 8, 12, 16, 20 e 24 px. Conserve raio de 8 px em controles e 12 px em superfícies agrupadas. Use áreas de toque de 44 px nos controles móveis. Reserve sombra para menus, modais e notificações sobrepostas.

## Componentes e movimento

- **Ações.** Use roxo para a ação principal da seção. Ações secundárias usam superfície neutra. Ações destrutivas combinam rótulo explícito, ícone e tinta de erro.
- **Configurações.** Use campos nativos com contorno e foco visível. O switch do popup é um checkbox nativo com aparência de chave. Seções usam resumos expansíveis.
- **Estados.** Indicadores de estado combinam texto e cor. Eventos concluídos aparecem em uma notificação curta. Problemas relevantes continuam visíveis no estado da transmissão.
- **Sobreposições.** Mensagem, estatísticas, controles e tela cheia têm camadas distintas. Menus preservam a visão do vídeo e podem ser fechados com teclado.
- **Movimento.** Use 140 ms para controles e 180 ms para menus, temas e painéis. Indicadores de espera têm animação finita. A preferência de movimento reduzido remove as transições e animações decorativas.

## Distribuição V2.0.0

O build inclui os ícones do manifesto, os favicons do espectador e o sprite local da interface. O verificador de distribuição confere os arquivos e as dimensões dos ícones do manifesto. O badge **LIVE** acompanha o estado da captura, inclusive após reiniciar o service worker. A cobertura de temas, foco e viewports está no [relatório de testes](TEST_REPORT.md).
