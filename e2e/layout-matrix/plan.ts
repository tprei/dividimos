import { DEFAULT_SETTING_ID, SETTINGS } from "./settings";
import { SHAPE_IDS, type ShapeId } from "./shapes";

export interface MatrixCell {
  id: string;
  shape: ShapeId;
  setting: string;
}

function cell(shape: ShapeId, setting: string): MatrixCell {
  return { id: `${shape}--${setting}`, shape, setting };
}

export function planCells(): MatrixCell[] {
  const everyShape = SHAPE_IDS.map((shape) => cell(shape, DEFAULT_SETTING_ID));
  const typicalSettings = SETTINGS.filter((setting) => setting.id !== DEFAULT_SETTING_ID).map(
    (setting) => cell("typical", setting.id),
  );
  return [...everyShape, ...typicalSettings, cell("long-names", "320x640")];
}
