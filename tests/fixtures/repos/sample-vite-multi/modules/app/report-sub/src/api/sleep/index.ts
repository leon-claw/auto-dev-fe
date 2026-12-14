// 接口定义来源：https://api.example.test/swagger/doc.json（同目录 swagger.json）
import { get } from "@modules/utils/http";

const PREFIX = "sleepapi/webdata/data/v1/agency-user";

/** 睡眠报告列表请求参数 */
export interface SleepReportParams {
  /** 评估模式：1睡眠分期 2特征波 3睡中干预 4呼吸暂停 */
  mode?: string;
}

/** 获取睡眠报告列表 */
export function getSleepReportList(params?: SleepReportParams) {
  return get(`${PREFIX}/get-sleep-report-list`, params);
}
