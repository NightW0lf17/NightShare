# Segurança do NightShare

## Auditoria e alterações da Etapa 6

A auditoria somente leitura do projeto encontrou RLS ativa em **flux_private.rooms** e **flux_private.members**, com acesso pelas funções RPC autenticadas. A política antiga de Broadcast permitia a todos os espectadores autorizados escrever no mesmo tópico. Um remetente declarado no corpo da mensagem, por si só, não provava qual espectador a enviou. A entrada antiga também podia criar vínculos sem reservar uma vaga no servidor.

A migration desabilita a RPC antiga de entrada e substitui as duas políticas de Broadcast. A função de sinalização consulta **auth.uid()** e decide o remetente, a sala e o destino no servidor. O anfitrião recebe num tópico privado da sala. Cada espectador autorizado recebe num tópico privado próprio. As regras de origem, papéis, tipos, destinatários, tamanho e frequência são verificadas antes da emissão. A autorização Realtime pode ficar em cache. Por isso, a revogação bloqueia novos envios na RPC, interrompe novos broadcasts ao destino revogado, notifica o anfitrião para fechar o peer e é reconciliada com as vagas válidas no próximo heartbeat. [Autorização Realtime](https://supabase.com/docs/guides/realtime/authorization)

Os endpoints de **public** usam **SECURITY INVOKER**. As operações privilegiadas ficam em **flux_private**, com **search_path** vazio, referências qualificadas, permissões explícitas e verificação de identidade. Não exponha **flux_private** na Data API. A leitura do catálogo não o encontrou entre os esquemas explicitamente declarados em variáveis de banco e papel, mas a configuração do painel deve ser conferida no deploy. Use somente chave publicável ou JWT legado **anon** na variável **VITE_SUPABASE_PUBLISHABLE_KEY**.

### Entradas e expiração

- A admissão reserva de uma a quatro vagas, usando bloqueio da linha da sala para serializar entradas. O heartbeat também reconcilia as vagas. Cada autorização é associada à sessão anônima, e o anfitrião mantém um peer por autorização.
- A senha é opcional. Quando definida, a RPC valida bcrypt com salt e custo 10. O limite de 72 bytes evita o truncamento do bcrypt. Cinco falhas da sessão ou 24 falhas da sala em uma janela de um minuto bloqueiam novas verificações até a janela passar.
- Bloqueio, troca de senha e rotação do convite preservam participantes autorizados. O identificador anterior é guardado como hash até a limpeza para distinguir o convite revogado. O código renovado tem 32 bytes aleatórios.
- Revogar um acesso bloqueia aquela identidade anônima na sala. Uma nova identidade ainda poderá tentar entrar pelo fluxo vigente. O produto não aplica bloqueio por endereço de rede.
- O lease do anfitrião e o do espectador são de 90 segundos, com renovação a cada 20 segundos. Uma vaga abandonada fica disponível após expirar. O encerramento invalida imediatamente as entradas.
- Com **pg_cron** instalado, **nightshare-prune-expired** roda a cada 15 minutos. Salas expiradas há pelo menos uma hora são excluídas em lotes de até mil. A cascata remove autorizações e convites invalidados. Tentativas antigas são removidas por índice de tempo. Para instalações sem pg_cron, agende **select flux_private.prune_rooms();** com o papel de manutenção, que não é concedido aos clientes.

### Dados em trânsito e chat

O chat vem desligado e roda sobre o canal de dados dos peers. O anfitrião atribui os rótulos e horários, valida até 500 caracteres e aceita no máximo um envio por segundo por sessão. A interface usa texto literal e mantém até 60 mensagens em memória. As mensagens e o histórico são descartados ao desativar o chat ou sair da sala. O banco e a sinalização não recebem o texto do chat.

O Broadcast do banco pode manter envelopes de sinalização por até três dias no armazenamento gerenciado do Supabase. Esses envelopes contêm metadados de negociação, que podem incluir endereços de rede. A mídia e as senhas ficam fora desse canal. [Broadcast do banco](https://supabase.com/docs/guides/realtime/broadcast)

## Disponibilidade

Na consulta de 9 de dezembro de 2026, **nightshare-weekly-healthcheck** estava ativo, com agendamento **0 12 * * 1**, e a tabela **cron.job_run_details** não retornou execuções para esse job. A configuração existente foi mantida. A referência oficial descreve atividade de usuários e requisições reais como sinais de atividade do projeto. Ela não documenta se consultas internas do pg_cron entram nesse cálculo. Projetos Free com pouca atividade durante sete dias podem ser pausados. [Política de pausa do plano Free](https://supabase.com/docs/guides/platform/free-project-pausing)

## Implantação

1. Valide em um projeto de homologação. Confirme o login anônimo, **pgcrypto** em **extensions**, **pg_cron** para a manutenção e canais Realtime privados. Mantenha **flux_private** fora dos esquemas expostos.
2. Encerre transmissões da versão anterior antes da troca. As versões anteriores usam uma RPC e tópicos desabilitados pela migration, portanto atualize banco, extensão e site em conjunto.
3. Revise a lista de migrations do projeto e aplique as migrations das Etapas 6 e 7 pelo fluxo **supabase db push** do projeto vinculado. Em instalações com baseline aplicada pelo SQL Editor, reconcilie o histórico antes de enviar alterações.
4. Compile com **npm ci** e **npm run build**. Instale a extensão de **dist/extension** e publique **dist/viewer**.
5. Teste uma sala descartável em homologação e confira as políticas, o fluxo do WebSocket privado e a execução da manutenção. A auditoria no projeto existente foi somente leitura.

## Auditoria da Etapa 7

O catálogo hospedado já contém as tabelas privadas da instalação inicial e mantém as antigas políticas Realtime de tópico compartilhado. O histórico do CLI registra somente a migration do healthcheck. As migrations de segurança e limpeza da V2 e de restrição da função de DDL permanecem pendentes nesse ambiente. A auditoria encontrou zero salas ativas, oito expiradas, seis índices e nenhum job de limpeza da V2. Duas sugestões de índices sem uso têm observação insuficiente para justificar remoção.

O Advisor identificou **public.rls_auto_enable()** como executável por clientes. A função é privilegiada e está vinculada ao gatilho de eventos DDL. A migration adicional revoga o privilégio de execução de **PUBLIC**, **anon** e **authenticated** quando a função tem a assinatura e o vínculo esperados. O teste PostgreSQL isolado verificou os privilégios e a preservação do gatilho. A auditoria também registrou o aviso de proteção contra senhas vazadas do Auth. As senhas de sala têm fluxo próprio, com bcrypt e limitação de tentativas.

A extensão tem CSP de scripts locais e apenas a permissão **offscreen**. A configuração Vercel do candidato declara CSP, bloqueio de incorporação, política de referência e exclusão de indexação. Na raiz pública estável foram observados HTTPS, **no-referrer** e **noindex, nofollow**. A CSP do candidato precisa ser conferida no preview. O cliente limita a espera de RPCs de sala a dez segundos e serializa renovação e saída do espectador para evitar reaproveitamento indevido de uma autorização.

## Reprodução dos testes

Instale **@electric-sql/pglite** em uma pasta temporária. Execute **node tests/room-security.mjs <pasta-temporária>/node_modules/@electric-sql/pglite**. O teste executa as migrations num PostgreSQL isolado com pgcrypto e simula as interfaces de Auth e Broadcast. Para o player, a suíte **tests/viewer-browser.mjs** usa WebRTC real com mídia sintética e sinalização local. Ela exercita chat, qualidade, rotação de link e áudio sem usar o banco hospedado.
