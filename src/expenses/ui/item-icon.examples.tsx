import type { ExampleSet } from "@/shared/ui/example";
import { ItemIcon } from "@/expenses/ui/item-icon";

const sampleIcons = ["pizza", "beer", "coffee", "juice", "pao_de_queijo"];

export const itemIconExamples: ExampleSet = {
  slug: "item-icon",
  name: "ItemIcon",
  group: "shared",
  source: "src/expenses/ui/item-icon.tsx",
  useWhen:
    "Use it in front of a bill item's name in receipt and room lists, at the sm size in dense rows, and not for people, groups or actions.",
  examples: [
    {
      id: "sizes",
      title: "Two sizes",
      render: () => (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {sampleIcons.map((icon) => (
              <ItemIcon key={icon} icon={icon} size="sm" />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {sampleIcons.map((icon) => (
              <ItemIcon key={icon} icon={icon} size="md" />
            ))}
          </div>
        </div>
      ),
    },
    {
      id: "in-row",
      title: "Beside item names",
      render: () => (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <ItemIcon icon="pizza" />
            <span className="text-base">Pizza calabresa</span>
          </div>
          <div className="flex items-center gap-3">
            <ItemIcon icon="beer" />
            <span className="text-base">Cerveja long neck</span>
          </div>
          <div className="flex items-center gap-3">
            <ItemIcon icon="pao_de_queijo" size="sm" />
            <span className="text-sm">Pão de queijo</span>
          </div>
          <div className="flex items-center gap-3">
            <ItemIcon />
            <span className="text-base">Taxa de serviço</span>
          </div>
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long item name",
      render: () => (
        <div className="flex items-start gap-3">
          <ItemIcon icon="juice" />
          <span className="text-base">
            Suco de laranja natural com hortelã e gengibre, servido com gelo e sem açúcar
          </span>
        </div>
      ),
    },
  ],
};
