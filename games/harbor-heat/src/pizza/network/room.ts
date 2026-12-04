export const PIZZA_GAME_ID = "harbor-heat";
export const PIZZA_ROOM_SEATS = 4;
export const PIZZA_ROOM_PATH = "/ws";

export function isPizzaRoomId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id);
}
