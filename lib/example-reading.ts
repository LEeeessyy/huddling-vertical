// Keep older shared links readable without offering to attach test articles to an account.
export const exampleId = "736604f4-3b22-4702-ba96-d4e6236a5ddf";
export const exampleTitle = "리워드 어플리케이션 이용동기와 혜택 및 손실요인이 추천의도에 미치는 영향";

export function isExampleReading(id: string) {
  return id === exampleId || id === "00000000-0000-4000-8000-000000000002";
}
