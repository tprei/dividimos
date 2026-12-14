import type { Receipt } from "./room";
import type { ShapeId } from "./shapes";

export interface PersonPlan {
  name: string;
  pixKey?: string;
}

export interface ExpensePlan {
  title: string;
  totalCents: number;
  creator: number;
}

export interface MessagePlan {
  from: number;
  text: string;
}

export interface ShapePlan {
  people: PersonPlan[];
  groupName: string | null;
  expenses: ExpensePlan[];
  messages: MessagePlan[];
  counterparty: number | null;
  dm: boolean;
  receipt: Receipt | null;
  billTitle: string;
}

const LARA: PersonPlan = { name: "Lara Souza", pixKey: "lara.souza@test.dividimos.local" };
const CAIO: PersonPlan = { name: "Caio Lima", pixKey: "caio.lima@test.dividimos.local" };
const BIA: PersonPlan = { name: "Bia Ramos", pixKey: "bia.ramos@test.dividimos.local" };

const BIG_GROUP_MEMBERS: PersonPlan[] = [
  { name: "Nina Rocha" },
  { name: "Tiago Mendes" },
  { name: "Helena Prado" },
  { name: "Rafael Teixeira" },
  { name: "Juliana Moraes" },
  { name: "Bruno Azevedo" },
  { name: "Camila Duarte" },
  { name: "Lucas Ferreira" },
  { name: "Marina Campos" },
];

const TYPICAL_RECEIPT: Receipt = {
  merchant: "Padaria Pão Quente",
  items: [
    { description: "Picanha na chapa", quantity: 1, unitPriceCents: 6_900, totalCents: 6_900 },
    { description: "Cerveja long neck", quantity: 2, unitPriceCents: 1_200, totalCents: 2_400 },
  ],
};

const LONG_RECEIPT: Receipt = {
  merchant: "Açougue e Mercearia Santa Conceição do Morro Alto",
  items: [
    {
      description: "Picanha de costela para churrasco, corte especial da casa",
      quantity: 1,
      unitPriceCents: 9_990,
      totalCents: 9_990,
    },
    {
      description: "Linguiça artesanal de frango com queijo minas e ervas finas",
      quantity: 2,
      unitPriceCents: 1_850,
      totalCents: 3_700,
    },
    {
      description: "Carvão vegetal de eucalipto para churrasqueira grande",
      quantity: 1,
      unitPriceCents: 3_290,
      totalCents: 3_290,
    },
    {
      description: "Pão de alho artesanal com manteiga de ervas",
      quantity: 3,
      unitPriceCents: 1_150,
      totalCents: 3_450,
    },
    {
      description: "Refrigerante de guaraná em garrafa de dois litros",
      quantity: 2,
      unitPriceCents: 1_290,
      totalCents: 2_580,
    },
  ],
};

export const SHAPE_PLANS: Record<ShapeId, ShapePlan> = {
  typical: {
    people: [LARA, CAIO, BIA],
    groupName: "Viagem para Paraty",
    expenses: [
      { title: "Pousada", totalCents: 48_000, creator: 1 },
      { title: "Gasolina", totalCents: 21_050, creator: 0 },
      { title: "Almoço no centro histórico", totalCents: 13_790, creator: 1 },
      { title: "Passeio de escuna", totalCents: 60_000, creator: 1 },
    ],
    messages: [
      { from: 1, text: "Fechei a pousada, depois mando o comprovante." },
      { from: 0, text: "Combinado! Eu cuido da gasolina." },
    ],
    counterparty: 1,
    dm: true,
    receipt: TYPICAL_RECEIPT,
    billTitle: "Almoço de domingo",
  },
  "long-names": {
    people: [
      {
        name: "Maria Conceição da Silva Albuquerque Nogueira",
        pixKey: "maria.conceicao@test.dividimos.local",
      },
      { name: "João Pedro Mendonça de Oliveira Fagundes", pixKey: "joao.pedro@test.dividimos.local" },
      { name: "Ana Beatriz Figueiredo Cavalcanti", pixKey: "ana.beatriz@test.dividimos.local" },
    ],
    groupName: "Churrasco de aniversário da Vovó Conceição 🎉 e família",
    expenses: [
      {
        title: "Locação de churrasqueira e mesas para quarenta convidados",
        totalCents: 35_000,
        creator: 1,
      },
      {
        title: "Carne, linguiça e carvão para o fim de semana prolongado",
        totalCents: 82_450,
        creator: 2,
      },
      { title: "Bebidas (cerveja, refrigerante e gelo)", totalCents: 27_990, creator: 0 },
    ],
    messages: [{ from: 1, text: "Pessoal, o pagamento da churrasqueira sai amanhã cedo." }],
    counterparty: 1,
    dm: true,
    receipt: LONG_RECEIPT,
    billTitle: "Churrasco de sábado na casa da Vovó Conceição, com a família toda",
  },
  "big-group": {
    people: [LARA, CAIO, BIA, ...BIG_GROUP_MEMBERS],
    groupName: "Turma do Jantar de Natal",
    expenses: [{ title: "Jantar de Natal", totalCents: 180_000, creator: 1 }],
    messages: [],
    counterparty: 1,
    dm: true,
    receipt: null,
    billTitle: "Ceia de Natal",
  },
  "max-amounts": {
    people: [LARA, CAIO],
    groupName: "Casa de praia",
    expenses: [{ title: "Diária da casa", totalCents: 99_999_999, creator: 1 }],
    messages: [],
    counterparty: 1,
    dm: false,
    receipt: null,
    billTitle: "Diária da casa",
  },
  "one-centavo": {
    people: [LARA, CAIO],
    groupName: "Centavos",
    expenses: [{ title: "Balinha", totalCents: 2, creator: 1 }],
    messages: [],
    counterparty: 1,
    dm: false,
    receipt: null,
    billTitle: "Balinha",
  },
  "many-expenses": {
    people: [LARA, CAIO, BIA],
    groupName: "Mês inteiro de contas",
    expenses: Array.from({ length: 55 }, (_, index) => ({
      title: `Despesa ${String(index + 1).padStart(2, "0")}`,
      totalCents: 1_000 + index * 137,
      creator: index % 3,
    })),
    messages: [],
    counterparty: null,
    dm: false,
    receipt: null,
    billTitle: "Almoço de domingo",
  },
  "new-user": {
    people: [{ name: "Nina Rocha" }],
    groupName: null,
    expenses: [],
    messages: [],
    counterparty: null,
    dm: false,
    receipt: null,
    billTitle: "Almoço de domingo",
  },
  "empty-group": {
    people: [LARA, CAIO],
    groupName: "Grupo sem contas",
    expenses: [],
    messages: [],
    counterparty: 1,
    dm: false,
    receipt: null,
    billTitle: "Almoço de domingo",
  },
};
