import { BRAND } from "@/shared/kernel/brand";

const SITE = `https://www.${BRAND.domain}`;

const ABOUT = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE}/#organization`,
      name: BRAND.name,
      url: SITE,
      logo: `${SITE}/icon-512.png`,
      email: BRAND.contact,
      sameAs: [
        "https://www.instagram.com/dividimos.ai/",
        "https://github.com/tprei/dividimos",
        BRAND.appStoreUrl,
      ],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE}/#website`,
      name: BRAND.name,
      url: SITE,
      inLanguage: "pt-BR",
      publisher: { "@id": `${SITE}/#organization` },
    },
    {
      "@type": ["MobileApplication", "WebApplication"],
      "@id": `${SITE}/#app`,
      name: BRAND.name,
      url: SITE,
      installUrl: BRAND.appStoreUrl,
      description:
        "App brasileiro e gratuito pra dividir a conta do bar, da viagem ou da casa. Lê a foto da notinha, cada pessoa marca o que consumiu pelo navegador, sem baixar nada, e o Pix sai com o valor certo.",
      applicationCategory: "FinanceApplication",
      operatingSystem: "iOS, Web",
      browserRequirements: "Requires JavaScript",
      inLanguage: "pt-BR",
      featureList: [
        "Lê os itens da notinha pela foto",
        "Cada pessoa marca o que consumiu, sem conta e sem baixar o app",
        "Calcula os 10% do garçom na parte de cada um",
        "Gera Pix copia e cola e QR code com o valor certo",
        "Mostra quem paga quem no grupo com menos transferências",
        "Cria a conta por voz ou por texto",
      ],
      offers: { "@type": "Offer", price: "0", priceCurrency: "BRL" },
      publisher: { "@id": `${SITE}/#organization` },
    },
  ],
};

/** Tells search engines and AI assistants, in the schema.org format, what this site is. */
export function AboutTheApp() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(ABOUT).replace(/</g, "\\u003c") }}
    />
  );
}
