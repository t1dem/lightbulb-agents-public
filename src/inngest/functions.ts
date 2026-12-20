import { billTheElectricity, confirmWarmUpCancellation, flipTheSwitch, notifyTenant } from "./building";
import { changeLightbulb } from "./change-lightbulb";
import { inspectLadder, neighborHoldsLadder } from "./crew";

export const functions = [
  changeLightbulb,
  inspectLadder,
  neighborHoldsLadder,
  notifyTenant,
  billTheElectricity,
  flipTheSwitch,
  confirmWarmUpCancellation,
];
