"use client";

import { useLayoutEffect, useState } from "react";
import type { PickTarget } from "@/rooms/domain/pick-line";

const OUT_MS = 320;
const HOME_MS = 200;
const BETWEEN_FACES_MS = 40;
const LONGEST_WAIT_MS = 160;
const ARC_STEPS = 12;
const DISSOLVE_STEPS = 3;
const PILL_FACE_PX = 28;
const GLIDE = { id: "glide", duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };

interface Place {
  x: number;
  y: number;
  width: number;
}

interface Spot {
  element: HTMLElement;
  holders: readonly string[];
  dot: string | undefined;
  place: Place;
  faces: ReadonlyMap<string, { element: HTMLElement; place: Place }>;
}

type Line = ReadonlyMap<string, Spot>;

interface Corner {
  left: number;
  top: number;
}

type Corners = ReadonlyMap<HTMLElement, Corner>;

interface Seat {
  element: HTMLElement;
  place: Place;
  isFace: boolean;
}

interface Flight {
  participantId: string;
  lineId: string;
  spotId: string;
  seat: Seat | null;
  carrier: HTMLElement;
  animation: Animation;
}

interface Trip {
  face: HTMLElement;
  size: number;
  from: Place;
  to: Place;
  delay: number;
  duration: number;
  dissolves: boolean;
}

function placeOf(element: Element): Place {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2, width };
}

function lineElement(board: HTMLElement, lineId: string): HTMLElement | undefined {
  return [...board.querySelectorAll<HTMLElement>("[data-line]")].find((element) => element.dataset.line === lineId);
}

function readLines(board: HTMLElement, lineIds?: readonly string[]): ReadonlyMap<string, Line> {
  return new Map(
    [...board.querySelectorAll<HTMLElement>("[data-line]")].flatMap((element) => {
      const { line = "" } = element.dataset;
      return !lineIds || lineIds.includes(line) ? [[line, readLine(element)] as const] : [];
    }),
  );
}

function readLine(line: HTMLElement): Line {
  return new Map(
    [...line.querySelectorAll<HTMLElement>("[data-spot]")].map((element) => {
      const { spot = "", holders = "", dot } = element.dataset;
      const faces = [...element.querySelectorAll<HTMLElement>("[data-face]")];
      return [
        spot,
        {
          element,
          holders: holders.split(" "),
          dot,
          place: placeOf(element),
          faces: new Map(faces.map((face) => [face.dataset.face ?? "", { element: face, place: placeOf(face) }])),
        },
      ];
    }),
  );
}

function seatIn(spot: Spot, participantId: string): Seat {
  const face = spot.faces.get(participantId);
  if (face && (spot.dot === undefined || spot.holders.length === 1)) return { ...face, isFace: true };
  if (face) return { element: face.element, place: spot.place, isFace: false };
  const rest = spot.element.querySelector<HTMLElement>("[data-rest]") ?? spot.element;
  return { element: rest, place: { ...placeOf(rest), width: PILL_FACE_PX }, isFace: false };
}

function openDots(line: Line): number {
  return [...line.values()].filter(({ dot }) => dot === "open").length;
}

function spotsOf(line: Line, participantId: string): string[] {
  return [...line].flatMap(([id, spot]) => (spot.holders.includes(participantId) ? [id] : []));
}

function movesOf(participantId: string, before: Line, after: Line) {
  const had = spotsOf(before, participantId);
  const has = spotsOf(after, participantId);
  const fresh = has.filter((id) => !had.includes(id));
  if ([...after.values()].every(({ dot }) => dot === undefined)) {
    return { participantId, landings: fresh, departure: had.findLast((id) => !has.includes(id)) };
  }
  const opened = openDots(after) - openDots(before);
  const landings = fresh.length > 0 ? fresh : has.slice(-1);
  return {
    participantId,
    landings: opened < 0 ? landings : [],
    departure: opened > 0 ? had.at(-1) : undefined,
  };
}

function peopleMoved(before: Line, after: Line): string[] {
  const holders = [...before.values(), ...after.values()].flatMap((spot) => spot.holders.filter(Boolean));
  return [...new Set(holders)].filter((id) => spotsOf(before, id).join() !== spotsOf(after, id).join());
}

function railSeat(board: HTMLElement, participantId: string): { element: HTMLElement; place: Place } | null {
  const element = [...board.querySelectorAll<HTMLElement>("[data-rail-face]")].find(
    (face) => face.dataset.railFace === participantId,
  );
  const edges = element?.closest("[data-rail-window]")?.getBoundingClientRect();
  if (!element || !edges) return null;
  const place = placeOf(element);
  const x = Math.min(edges.right - place.width / 2, Math.max(edges.left + place.width / 2, place.x));
  return { element, place: { ...place, x } };
}

function arc({ from, to, size, dissolves }: Trip): Keyframe[] {
  const across = from.x - to.x;
  const down = from.y - to.y;
  const bend = Math.min(32, Math.hypot(across, down) * 0.1) * (across < 0 ? -1 : 1);
  return Array.from({ length: ARC_STEPS + 1 }, (_, step) => {
    const flown = 1 - (1 - step / ARC_STEPS) ** 2.4;
    const x = across * (1 - flown) + bend * Math.sin(Math.PI * flown);
    const scale = (from.width + (to.width - from.width) * flown) / size;
    return {
      transform: `translate(${x}px, ${down * (1 - flown)}px) scale(${scale})`,
      opacity: dissolves ? Math.min(1, (ARC_STEPS - step) / DISSOLVE_STEPS) : 1,
    };
  });
}

function depart(layer: HTMLElement, trip: Trip): Pick<Flight, "carrier" | "animation"> {
  const origin = layer.getBoundingClientRect();
  const { face, size, to, delay, duration } = trip;
  const carrier = document.createElement("span");
  carrier.className = "absolute flex transition-[translate] duration-150";
  carrier.style.left = `${to.x - size / 2 - origin.left}px`;
  carrier.style.top = `${to.y - size / 2 - origin.top}px`;
  carrier.style.width = `${size}px`;
  carrier.style.height = `${size}px`;
  carrier.append(face.cloneNode(true));
  layer.append(carrier);
  for (const entrance of carrier.getAnimations({ subtree: true })) entrance.cancel();
  return { carrier, animation: carrier.animate(arc(trip), { delay, duration, fill: "both" }) };
}

function hideUntilLanding({ element }: Seat, duration: number) {
  element.animate([{ opacity: 0 }, { opacity: 0 }], { duration });
}

function readCorners(board: HTMLElement): Corners {
  const elements = [...board.querySelectorAll<HTMLElement>("[data-line], [data-glide], [data-spot]:not([data-dot])")];
  return new Map(
    elements.map((element) => {
      const { left, top } = element.getBoundingClientRect();
      return [element, { left, top }];
    }),
  );
}

function movedBy(element: HTMLElement | null | undefined, before: Corners, after: Corners) {
  const from = element && before.get(element);
  const to = element && after.get(element);
  return from && to ? { x: from.left - to.left, y: from.top - to.top } : { x: 0, y: 0 };
}

function slide(before: Corners, after: Corners) {
  for (const element of after.keys()) {
    const own = movedBy(element, before, after);
    const row = movedBy(element.parentElement?.closest<HTMLElement>("[data-line]"), before, after);
    const x = own.x - row.x;
    const y = own.y - row.y;
    if (!before.has(element) || (x === 0 && y === 0)) continue;
    element.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], GLIDE);
  }
}

function glideFaces(before: Line, after: Line, cornersBefore: Corners, cornersAfter: Corners) {
  for (const [id, spot] of after) {
    const earlier = before.get(id);
    if (!earlier || spot.dot !== undefined || earlier.holders.join() === spot.holders.join()) continue;
    const box = movedBy(spot.element, cornersBefore, cornersAfter);
    for (const [participantId, { element, place }] of spot.faces) {
      const from = earlier.faces.get(participantId)?.place;
      if (!from) continue;
      for (const entrance of element.getAnimations({ subtree: true })) {
        if (entrance instanceof CSSAnimation) entrance.cancel();
      }
      const x = from.x - place.x - box.x;
      const y = from.y - place.y - box.y;
      const start = `translate(${x}px, ${y}px) scale(${from.width / place.width})`;
      element.animate([{ transform: start }, { transform: "none" }], GLIDE);
    }
  }
}

function createFaceFlights() {
  const airborne = new Set<Flight>();
  let board: HTMLElement | null = null;
  let layer: HTMLElement | null = null;
  let tapped: { people: PickTarget | null; lines: ReadonlyMap<string, Line>; corners: Corners } | null = null;

  function launch(
    heading: Pick<Flight, "participantId" | "lineId" | "spotId" | "seat">,
    deck: HTMLElement,
    trip: Trip,
  ) {
    const flight: Flight = { ...heading, ...depart(deck, trip) };
    airborne.add(flight);
    flight.animation.onfinish = () => {
      flight.carrier.remove();
      airborne.delete(flight);
    };
  }

  function sendAll(
    room: HTMLElement,
    deck: HTMLElement,
    lineId: string,
    people: PickTarget,
    before: Line,
    after: Line,
  ) {
    const moves = people.map((participantId) => movesOf(participantId, before, after));
    const flying = moves.filter(({ landings, departure }) => landings.length > 0 || departure !== undefined);
    const wait = Math.min(BETWEEN_FACES_MS, LONGEST_WAIT_MS / (flying.length - 1));
    for (const [index, { participantId, landings, departure }] of flying.entries()) {
      const rail = railSeat(room, participantId);
      const delay = index === 0 ? 0 : index * wait;
      const left = departure === undefined ? undefined : before.get(departure);
      if (rail && left && departure !== undefined) {
        const incoming = [...airborne].find(
          (flight) => flight.spotId === departure && flight.participantId === participantId && flight.seat !== null,
        );
        const from = incoming ? placeOf(incoming.carrier) : (left.faces.get(participantId)?.place ?? left.place);
        incoming?.animation.finish();
        const trip = { from, to: rail.place, delay, duration: HOME_MS, dissolves: true };
        launch({ participantId, lineId, spotId: departure, seat: null }, deck, {
          ...trip,
          face: rail.element,
          size: rail.place.width,
        });
      }
      const seats = landings.flatMap((spotId) => {
        const spot = after.get(spotId);
        return spot ? [{ spotId, seat: seatIn(spot, participantId) }] : [];
      });
      for (const { seat } of seats) hideUntilLanding(seat, delay + OUT_MS);
      const [first] = seats;
      if (!rail || !first) continue;
      const { spotId, seat } = first;
      launch({ participantId, lineId, spotId, seat }, deck, {
        face: seat.isFace ? seat.element : rail.element,
        size: seat.isFace ? seat.place.width : rail.place.width,
        from: rail.place,
        to: seat.place,
        delay,
        duration: OUT_MS,
        dissolves: !seat.isFace,
      });
    }
  }

  function keepOnCourse(room: HTMLElement) {
    for (const flight of airborne) {
      if (!flight.seat) continue;
      const line = lineElement(room, flight.lineId);
      const spot = line && readLine(line).get(flight.spotId);
      if (!spot?.holders.includes(flight.participantId)) continue;
      const seat = seatIn(spot, flight.participantId);
      flight.carrier.style.translate = `${seat.place.x - flight.seat.place.x}px ${seat.place.y - flight.seat.place.y}px`;
      if (seat.element === flight.seat.element) continue;
      const leftMs =
        Number(flight.animation.effect?.getComputedTiming().endTime) - Number(flight.animation.currentTime);
      if (leftMs > 0) hideUntilLanding(seat, leftMs);
      flight.seat = { ...flight.seat, element: seat.element };
    }
  }

  function watch(people: PickTarget | null, lineIds: readonly string[] | undefined, act: () => void) {
    if (board && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      tapped = { people, lines: readLines(board, lineIds), corners: readCorners(board) };
      requestAnimationFrame(() => {
        tapped = null;
      });
    }
    act();
  }

  return {
    attachBoard: (element: HTMLElement | null) => {
      board = element;
    },
    attachLayer: (element: HTMLElement | null) => {
      layer = element;
    },
    follow: (lineId: string, people: PickTarget, act: () => void) => watch(people, [lineId], act),
    followBack: (act: () => void) => watch(null, undefined, act),
    settle: () => {
      if (!board || !layer || (tapped === null && airborne.size === 0)) return;
      for (const animation of board.getAnimations({ subtree: true })) {
        if (animation.id === GLIDE.id) animation.finish();
      }
      const start = tapped;
      tapped = null;
      if (!start) return keepOnCourse(board);
      const afterLines = readLines(board, [...start.lines.keys()]);
      const corners = readCorners(board);
      const flown = new Set<string>();
      for (const [lineId, after] of afterLines) {
        const before = start.lines.get(lineId);
        if (!before) continue;
        const people = (start.people ?? peopleMoved(before, after)).filter((id) => !flown.has(id));
        sendAll(board, layer, lineId, people, before, after);
        people.forEach((id) => flown.add(id));
      }
      keepOnCourse(board);
      for (const [lineId, after] of afterLines) {
        const before = start.lines.get(lineId);
        if (before) glideFaces(before, after, start.corners, corners);
      }
      slide(start.corners, corners);
    },
    whenLanded: (): Promise<unknown> => Promise.all([...airborne].map(({ animation }) => animation.finished)),
  };
}

export function useFaceFlights() {
  const [flights] = useState(createFaceFlights);
  useLayoutEffect(() => flights.settle());
  return flights;
}
