# Dashboard chart and alerts checklist — task 4.28

Status: **NOT RUN**. Automated tests do not mean a real device/browser screen has been checked.

Record for each run: date, platform, app/build or commit, account role/permissions, result, and any issue.

## Data and permissions
- [ ] Last seven local business dates appear oldest first, including today.
- [ ] Each day equals completed sales on that business date minus completed sale returns recorded on that business date.
- [ ] Draft/void documents and dates outside the seven-day window do not affect the chart.
- [ ] A negative daily net caused by returns is visibly negative and does not crash the chart.
- [ ] A user with `sales.view` sees only their own permitted sales; `sales.view_all` sees all sales.
- [ ] Without sales-view permission, the chart says it is unavailable rather than showing zero.
- [ ] Low-stock/out-of-stock alerts match active products and combined balances across batches/locations.
- [ ] Expiry alerts include active batches with positive stock from today through 90 days, inclusive.
- [ ] Names are hidden when `products.view` is absent; costs and purchase prices are never displayed.
- [ ] Without `inventory.view`, alerts say they are unavailable; a permitted empty result says there are no current alerts.
- [ ] More than ten alerts are prioritized and the full count is still shown.
- [ ] A failed read shows a fixed safe error and retry; no business data changes.

## Platform runs
- [ ] Android phone — version/build: __________ result: __________
- [ ] Android tablet — version/build: __________ result: __________
- [ ] Web browser — browser/version: __________ result: __________
- [ ] Windows — version/build: __________ result: __________
