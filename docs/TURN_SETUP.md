# TURN (homologação)
1. Crie uma chave em Cloudflare Dashboard > Realtime > TURN Server.
2. No Supabase > Edge Functions > Secrets, registre TURN_KEY_ID e TURN_KEY_API_TOKEN. Não coloque os valores no .env do Vite, no Git ou na extensão.
3. Publique a função nightshare-turn a partir de supabase/functions/nightshare-turn/index.ts com verificação JWT ativa. A função também valida a sessão e a participação na sala pelas RPCs existentes. O cliente solicita credenciais uma vez por sala e mantém STUN como alternativa.
4. Habilite VITE_TURN_ENABLED=true no .env local e no ambiente de preview do viewer na Vercel. Compile e recarregue a extensão apontando VITE_VIEWER_URL para o preview correspondente.
5. Teste com uma fonte própria (vídeo local ou página de teste), em duas redes diferentes, e confirme em chrome://webrtc-internals que os candidatos relay estão presentes e que a transmissão funciona. Configure controles de consumo e limitação de emissão antes de publicar para o público; esta função não inclui uma quota durável por conta. Credenciais expiram em 24 horas e não são renovadas durante sessões mais longas.
6. TURN resolve falhas de caminho ICE, mas não reduz o upload multiplicado pelos espectadores. Para baixa banda, use o botão Internet fraca em Qualidade e aplique, se já estiver transmitindo.
