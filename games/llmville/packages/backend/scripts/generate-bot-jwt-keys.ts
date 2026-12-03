/**
 * Generates the RS256 keypair for LLMville bot JWT auth and prints the backend env values:
 *   BOT_JWT_ISSUER
 *   BOT_JWT_PRIVATE_KEY  (base64 PKCS8, used by bots.ts to sign tokens)
 *   BOT_JWT_PUBLIC_JWK   (the public JWK, used by auth.ts to verify them)
 */
import { exportJWK, exportPKCS8, generateKeyPair } from "jose";

const ISSUER = "https://llmville.com/bot";

async function main() {
  const keys = await generateKeyPair("RS256", { extractable: true });
  const privateKey = await exportPKCS8(keys.privateKey);
  const publicJwk = await exportJWK(keys.publicKey);

  console.log(`BOT_JWT_ISSUER=${ISSUER}`);
  console.log(`BOT_JWT_PRIVATE_KEY=${Buffer.from(privateKey.trim()).toString("base64")}`);
  console.log(`BOT_JWT_PUBLIC_JWK=${JSON.stringify({ use: "sig", alg: "RS256", kid: "bot-1", ...publicJwk })}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
