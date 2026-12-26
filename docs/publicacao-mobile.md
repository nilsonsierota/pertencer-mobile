# Publicação do Pertencer Mobile

Os dois apps usam `com.pertencer.app` e o Firebase `pertencer-abf24`. Configure o ambiente `production` do projeto Expo/EAS com os valores de cliente Firebase `EXPO_PUBLIC_FIREBASE_*` e o OAuth Web `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`. Configure também o ambiente `preview` com esses valores se o teste usar a conta de QA do site. Essas variáveis entram no aplicativo. Guarde chaves de assinatura e de envio nas credenciais do EAS.

## Android

1. Vincule este repositório ao projeto Expo que ficará com a equipe do Pertencer.
2. Gere o Android App Bundle com `eas build --platform android --profile production`. Para instalar sem passar pela loja, use o perfil `preview`, que gera um APK.
3. Na Play Console, crie o app e ative Play App Signing. No Firebase, cadastre o SHA-1 do certificado com que o app será instalado. Use o certificado de assinatura do Google Play para a loja e o SHA-1 da chave do build para APKs instalados diretamente.
4. Teste o login Google e o fluxo de leitura com o app baixado pelo teste interno. O perfil de envio usa o canal interno. O envio automático exige uma conta de serviço autorizada na Play Console.

## iOS

1. Crie o app no App Store Connect e vincule a equipe Apple ao EAS. O perfil de produção usa a imagem do Expo SDK 54 com Xcode 26.
2. Gere o IPA com `eas build --platform ios --profile production` e envie primeiro ao TestFlight. É preciso provisionamento de distribuição e acesso ao App Store Connect.
3. O iOS usa e-mail e senha por padrão. Para habilitar o Google no iOS, disponibilize a alternativa exigida pela Apple para login social, configure `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` para o bundle acima e então ative `EXPO_PUBLIC_ENABLE_GOOGLE_IOS`. O Expo configura o retorno do OAuth com base no ID informado.
4. Antes de convidar usuários que usavam apenas Google no site, confirme um caminho de acesso à conta já existente. Vincule e-mail e senha à conta original ou conclua o login social compatível com a App Store para preservar o progresso.

Para testar no simulador de um Mac sem certificados da Apple, gere `eas build --platform ios --profile ios-simulator`.

## Antes de enviar para revisão

- Disponibilize a exclusão da conta e dos dados pelo app e publique o endereço de solicitação que o Google Play pede.
- Disponibilize a política de privacidade no app e preencha as declarações de privacidade nas duas lojas.
- Confirme no teste interno do Android e no TestFlight que a conta de QA entra, abre os planos 2026 e 2027 e recupera o progresso do site. Use uma conta Google de QA para validar o login social.
