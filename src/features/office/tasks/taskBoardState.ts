import { isKanbanManagedTaskId } from "@/lib/tasks/gateway";
import {
  defaultTaskBoardPreference,
  type TaskBoardCard,
  type TaskBoardPreference,
  type TaskBoardStatus,
} from "@/features/office/tasks/types";

type TaskBoardAction =
  | { type: "hydrate"; preference: TaskBoardPreference }
  | { type: "upsert"; card: TaskBoardCard }
  | { type: "upsertMany"; cards: TaskBoardCard[] }
  | { type: "replaceKanban"; cards: TaskBoardCard[] }
  | { type: "update"; cardId: string; patch: Partial<TaskBoardCard> }
  | { type: "move"; cardId: string; status: TaskBoardStatus }
  | { type: "remove"; cardId: string }
  | { type: "select"; cardId: string | null };

const compareCards = (left: TaskBoardCard, right: TaskBoardCard) => {
  const leftArchived = left.isArchived ? 1 : 0;
  const rightArchived = right.isArchived ? 1 : 0;
  if (leftArchived !== rightArchived) return leftArchived - rightArchived;
  const leftAt = Date.parse(left.updatedAt) || 0;
  const rightAt = Date.parse(right.updatedAt) || 0;
  if (leftAt !== rightAt) return rightAt - leftAt;
  return left.title.localeCompare(right.title);
};

export const sortTaskBoardCards = (cards: TaskBoardCard[]): TaskBoardCard[] =>
  [...cards].sort(compareCards);

// Agent updates can rebuild cards with identical fields. Compare by value
// so the board can retain its state and skip unnecessary persistence.
const sameValue = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameValue(item, right[index]));
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    const leftKeys = Object.keys(leftRecord);
    const rightKeys = Object.keys(rightRecord);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key) =>
      Object.hasOwn(rightRecord, key) && sameValue(leftRecord[key], rightRecord[key]),
    );
  }
  return false;
};

export const sameTaskBoardCard = (left: TaskBoardCard, right: TaskBoardCard): boolean =>
  sameValue(left, right);

const sameCardList = (left: TaskBoardCard[], right: TaskBoardCard[]): boolean =>
  left.length === right.length && left.every((card, index) => sameTaskBoardCard(card, right[index]));

export const upsertTaskBoardCard = (
  cards: TaskBoardCard[],
  nextCard: TaskBoardCard,
): TaskBoardCard[] => {
  const cardId = nextCard.id.trim();
  if (!cardId) return cards;
  const existingIndex = cards.findIndex((card) => card.id === cardId);
  if (existingIndex < 0) return sortTaskBoardCards([...cards, nextCard]);
  if (sameTaskBoardCard(cards[existingIndex], nextCard)) return cards;
  const next = [...cards];
  next[existingIndex] = nextCard;
  return sortTaskBoardCards(next);
};

export const taskBoardReducer = (
  state: TaskBoardPreference = defaultTaskBoardPreference(),
  action: TaskBoardAction,
): TaskBoardPreference => {
  switch (action.type) {
    case "hydrate": {
      const cards = sortTaskBoardCards(action.preference.cards);
      if (
        state.selectedCardId === action.preference.selectedCardId &&
        sameCardList(state.cards, cards)
      ) {
        return state;
      }
      return {
        cards,
        selectedCardId: action.preference.selectedCardId,
      };
    }
    case "upsert": {
      const cards = upsertTaskBoardCard(state.cards, action.card);
      return cards === state.cards ? state : { ...state, cards };
    }
    case "replaceKanban": {
      const cards = sortTaskBoardCards([
        ...state.cards.filter((card) => !isKanbanManagedTaskId(card.id)),
        ...action.cards,
      ]);
      if (sameCardList(state.cards, cards)) return state;
      return { ...state, cards, selectedCardId: cards.some((card) => card.id === state.selectedCardId)
        ? state.selectedCardId : null };
    }
    case "upsertMany": {
      let cards = state.cards;
      for (const card of action.cards) {
        cards = upsertTaskBoardCard(cards, card);
      }
      return cards === state.cards ? state : { ...state, cards };
    }
    case "update": {
      const existing = state.cards.find((card) => card.id === action.cardId);
      if (!existing) return state;
      return {
        ...state,
        cards: upsertTaskBoardCard(state.cards, {
          ...existing,
          ...action.patch,
          updatedAt: action.patch.updatedAt ?? new Date().toISOString(),
        }),
      };
    }
    case "move": {
      const existing = state.cards.find((card) => card.id === action.cardId);
      if (!existing) return state;
      return {
        ...state,
        cards: upsertTaskBoardCard(state.cards, {
          ...existing,
          status: action.status,
          updatedAt: new Date().toISOString(),
        }),
      };
    }
    case "remove": {
      const cards = state.cards.filter((card) => card.id !== action.cardId);
      return {
        cards,
        selectedCardId:
          state.selectedCardId === action.cardId ? cards[0]?.id ?? null : state.selectedCardId,
      };
    }
    case "select":
      return {
        ...state,
        selectedCardId: action.cardId,
      };
    default:
      return state;
  }
};
