# Proteção de consumo TURN

Configure no Supabase Edge Functions Secrets: CF_ACCOUNT_ID (ID da conta) e CF_ANALYTICS_TOKEN (token da Cloudflare com Account Analytics: Read somente para a conta). Não use o token de geração de credenciais TURN para analytics.

O servidor verifica o egress TURN agregado da conta nos últimos 31 dias de calendário UTC antes de cada emissão. A partir de 700 GB registra aviso nos logs; a partir de 800 GB bloqueia novas credenciais. Erros ou ausência de configuração bloqueiam a emissão. TURN_DISABLED=true é o interruptor manual para novas credenciais. O P2P segue disponível.

Limites adicionais: credenciais de 2 horas, no máximo 10 emissões em 2h05, 40 em 24h e 3 por usuário em uma hora; tentativas com falha também ocupam vagas. Chamadas simultâneas são serializadas no banco. A credencial pode expirar durante transmissões longas: não há renovação automática.

A proteção não é um limite de faturamento garantido: analytics pode atrasar, credenciais já emitidas ainda podem ser utilizadas, o período consultado não é necessariamente o ciclo da fatura e outros serviços (incluindo SFU) não entram nessa consulta. Revogue credenciais anteriores quando necessário. Consulte o painel da Cloudflare e não exponha as chaves.

Referências: https://developers.cloudflare.com/realtime/turn/analytics/ e https://developers.cloudflare.com/realtime/turn/generate-credentials/
