## V6.3
- Year-end closing: read-only preview, worker debt totals, mandatory pre-close backup confirmation, year-specific archival, stale-preview detection, duplicate-year protection, and verified recovery copies. Future advances remain intact; future Payroll or unresolved December records block closing.
- Closed years: historical Payroll, Payslip reprint (read-only), Dashboard and worker ledger; archive and closing register included in backups. Prevent pre-close backups from overwriting post-close records.
- Carry-forward entries cannot be overwritten by same-day regular advances; stale advance row identity and Payroll closing epoch checked on write.
- Version 6.3.0 and refreshed cache namespaces. No automatic year-end close or schema reset.

## V6.2
- Optimistic payment date display; batch save confirmation and rollback.

## V6.1
- Refresh all visible payment dates after server confirmation without rebuilding the list.
- Show outstanding advance and permit totals in debt history after repayment data loads.

## V6.0
- Shared monthly payment date across companies.
- Remove redundant debt total and align deduction summary.

## V5.9
Version labels on all pages, versioned assets, network-first PWA resources, ledger controls and backup filename. Backup fixture tested.

## V5.8
- Normalize history dates and initialize totals; preserve running debts.
- Full-width worker/year controls, page version labels, versioned backup filename.

# V5.7 Enterprise Stable

- Added Worker Financial History annual/monthly ledger page.
- Includes salary, allowance, live commission, annual bonus, absence deduction, advances, permit charges, repayments, and month-end outstanding balances.
- Added print/PDF and Excel-compatible export.
- Added Annual Bonus as a distinct Payroll income field and Payslip line.
- Reads current and archived year-end Advance/Payroll records.
- Version, API, cache and service-worker identifiers updated to V5.7 / 5.7.0.

# V5.7 Enterprise Stable

- 修复 Dashboard 当月离职记录未显示。
- 当月有离职才显示「本月离职」；没有离职时整个区块隐藏。
- 在职工人数计算保持不变。
- 离职日期继续使用 dd-mm-yyyy。
- Payroll / Advance / 欠款 / Payslip / Payment Date 核心逻辑未修改。

# V5.7 Enterprise Stable

- Resignation date defaults to today and can be changed before confirmation.
- Saves resignation date permanently as dd-mm-yyyy.
- Worker page shows resigned-worker history.
- Dashboard shows selected-month resignation count and details.
- Existing Payroll/Advance/Payslip/debt calculations unchanged.

# V5.7 Enterprise Stable

- 系统资料 Revision 改为「Revision（上次 → 当前）」格式，例如 310 → 311。
- Payment Date 不能为空；新 Payroll 默认当天，电脑端可修改并保存。
- 修改 Payment Date 后，Payslip 立即读取该笔 Payroll 已保存日期，不再按月份自动改成次月 1 日。
- 编辑既有 Payroll 时保留原本已保存 Payment Date，不会被当天日期覆盖。
- 手机端继续 Read Only，只显示该笔 Payroll 已保存 Payment Date。
- 所有用户可见日期继续统一 dd-mm-yyyy。

# V5.7 Enterprise Stable

- 首页新增统一「系统状态 / 重新检查」，正常不展开；异常点击状态才显示检查重点。
- Dashboard 年底结转下新增「系统资料」。
- Payment Date 电脑端固定显示 dd-mm-yyyy，选择/保存时不再变灰；手机端继续 Read Only 并显示已保存日期。
- 所有现有工资、欠款、Payslip 计算逻辑保持不变。

# V5.7 Enterprise Stable

- Based strictly on V5.0 Enterprise Stable.
- Payment Date for a new Payroll defaults to the current date.
- Desktop: saved Payroll cards show an editable Payment Date beside the Payslip action; changing it updates only that Payroll snapshot date.
- Mobile: Payment Date is visible but read-only.
- Reopening or reprinting a saved Payroll/Payslip keeps the saved Payment Date; it does not change to the current date.
- Payroll salary, deduction, debt, absence and Payslip calculations are unchanged.
- Current UI/API/resource/cache/package versions updated to V5.3 / API 5.7.0.
