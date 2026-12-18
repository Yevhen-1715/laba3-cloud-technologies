// Один JSON-рядок на подію: так журнали зручно фільтрувати в CloudWatch Logs Insights.
export const log = (level, message, fields = {}) =>
  console.log(JSON.stringify({ level, message, ...fields }));
