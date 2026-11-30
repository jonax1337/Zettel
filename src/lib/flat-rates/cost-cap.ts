/**
 * Kostendeckelung (BMF-Schreiben vom 18.11.2009, Rn. 18; Anleitung zur Anlage EÜR, Zeile 20):
 * the flat value of the private use and the flat reduction for trips to the place of business
 * together never exceed the car's actual costs. The reduction comes first, the private use gets
 * what is left.
 */
export type CarFlatValues = { privateUseCent: number; commuteReductionCent: number };

export function capCarFlatValues(values: CarFlatValues, actualCostCent: number): CarFlatValues {
  const costs = Math.max(0, actualCostCent);
  const commuteReductionCent = Math.min(values.commuteReductionCent, costs);
  return {
    commuteReductionCent,
    privateUseCent: Math.min(values.privateUseCent, costs - commuteReductionCent),
  };
}
