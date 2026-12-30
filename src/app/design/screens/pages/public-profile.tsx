import { OutsideProfile } from "@/shell/ui/person-page/outside-profile";
import { PublicPerson } from "@/shell/ui/person-page/public-person";
import { leo, marina } from "../sample/people";
import type { Screens } from "../screen";

const address = { path: `/u/${leo.handle}`, params: { handle: leo.handle } };
const signIn = { href: `/auth?next=${encodeURIComponent(address.path)}`, label: "Entrar no Dividimos" };

export const screens: Screens = {
  filled: { ...address, shell: "app", render: () => <PublicPerson profile={{ ...leo, key: null }} /> },
  loading: { ...address, shell: "opening" },
  "signed-out": {
    ...address,
    shell: "none",
    signedOut: true,
    render: () => (
      <OutsideProfile person={leo} title={leo.name} from={`@${leo.handle}`} action={signIn} signedIn={false} />
    ),
  },
  own: {
    path: `/u/${marina.handle}`,
    params: { handle: marina.handle },
    shell: "none",
    render: () => (
      <OutsideProfile
        person={marina}
        title={marina.name}
        from={`@${marina.handle}`}
        action={{ href: "/app/profile", label: "Abrir meu perfil" }}
        signedIn
      />
    ),
  },
};
