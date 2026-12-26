//! Slovak capital-gains tax estimator and tax-loss harvesting planner.
//!
//! Rules implemented (for information, not tax advice):
//! - Only gains/losses on securities held one year or less are taxable
//!   (the one-year holding test, § 8(1)(e) Income Tax Act).
//! - Short-term losses offset short-term gains of the same type; an excess
//!   loss is disregarded (Act 595/2003 § 8(2)) - no carry-forward or offset
//!   against other income types.
//! - The first 500 EUR of the positive net result is exempt (§ 9(1)(i)).
//! - The remaining tax base is charged progressive 2026 income tax
//!   (19 / 25 / 30 / 35 %) stacked on other taxable income, plus the 16 %
//!   health contribution when applicable. A flat `tax_rate` can override
//!   the bands for what-if modelling.
//! - Time test (§ 9(1)(k)): held MORE than one calendar year AND admitted to
//!   a regulated market for more than one year. We only know the acquisition
//!   date, so the admission test is assumed to pass for older listings.
//! - Harvesting candidate losses are unrealized losses on positions held
//!   one year or less; only losses needed to reduce a positive taxable
//!   base are flagged as useful.

use std::collections::HashMap;

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use rust_decimal::prelude::ToPrimitive;
use serde::{Deserialize, Serialize};

use crate::Position;

pub const DEFAULT_EXEMPTION_EUR: f64 = 500.0;
pub const DEFAULT_HEALTH_RATE_PCT: f64 = 16.0;
/// 2026 income-tax bands (upper bound of the base, rate %). The highest
/// threshold is open-ended. Thresholds are 154.8x / 212.4x / 264x the 2026
/// subsistence minimum; confirm them with the Financial Administration.
pub const TAX_BANDS_2026: [(Option<f64>, f64); 4] = [
    (Some(43_983.32), 19.0),
    (Some(60_349.21), 25.0),
    (Some(75_010.32), 30.0),
    (None, 35.0),
];

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TaxArgs {
    /// Realized short-term securities gains in EUR for the tax year.
    #[serde(default)]
    pub realized_gains: f64,
    /// Realized short-term securities losses in EUR for the tax year.
    #[serde(default)]
    pub realized_losses: f64,
    /// Annual exemption on net securities income (500 EUR).
    #[serde(default = "default_exemption")]
    pub exemption: f64,
    /// Optional flat income-tax rate in percent. When omitted, the 2026
    /// progressive bands are used on `other_taxable_income + tax base`.
    #[serde(default)]
    pub tax_rate: Option<f64>,
    /// Rest of the taxpayer's annual tax base before adding this securities
    /// gain (used to find the progressive bracket).
    #[serde(default)]
    pub other_taxable_income: f64,
    /// Health contribution rate in percent.
    #[serde(default = "default_health_rate")]
    pub health_rate: f64,
    /// Tax year (defaults to the year of `as_of`).
    #[serde(default)]
    pub year: Option<i32>,
    /// Optional reference date (`YYYY-MM-DD`) for holding-period tests.
    #[serde(default)]
    pub as_of: Option<String>,
}

fn default_exemption() -> f64 {
    DEFAULT_EXEMPTION_EUR
}
fn default_health_rate() -> f64 {
    DEFAULT_HEALTH_RATE_PCT
}

impl Default for TaxArgs {
    fn default() -> Self {
        Self {
            realized_gains: 0.0,
            realized_losses: 0.0,
            exemption: DEFAULT_EXEMPTION_EUR,
            tax_rate: None,
            other_taxable_income: 0.0,
            health_rate: DEFAULT_HEALTH_RATE_PCT,
            year: None,
            as_of: None,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TaxResult {
    pub year: i32,
    pub realized_gains: f64,
    pub realized_losses: f64,
    /// Gains minus losses, before the exemption (may be negative).
    pub net_short_term: f64,
    pub exemption_used: f64,
    pub tax_base: f64,
    pub income_tax: f64,
    pub health_contribution: f64,
    pub total_levies: f64,
    /// Excess loss over gains in the short-term bucket. Under § 8(2) it is
    /// disregarded (cannot create a tax loss or be carried forward).
    pub disregarded_loss: f64,
}

impl TaxResult {
    /// Effective levy on the gross gains (0..1).
    pub fn effective_rate(&self) -> f64 {
        if self.realized_gains > 0.0 {
            (self.total_levies / self.realized_gains).clamp(0.0, 1.0)
        } else {
            0.0
        }
    }
}

/// Calculate the Slovak tax and health contributions on short-term securities income.
pub fn calculate(args: &TaxArgs, as_of: NaiveDate) -> TaxResult {
    let year = args.year.unwrap_or(as_of.year());
    let gains = args.realized_gains.max(0.0);
    let losses = args.realized_losses.max(0.0);
    let net = gains - losses;
    let net_positive = net.max(0.0);
    let exemption = args.exemption.max(0.0);
    let exemption_used = net_positive.min(exemption);
    let tax_base = round2(net_positive - exemption_used);
    let other = args.other_taxable_income.max(0.0);
    let income_tax = round2(match args.tax_rate {
        Some(rate) => tax_base * rate.max(0.0) / 100.0,
        None => income_tax_for(other + tax_base) - income_tax_for(other),
    });
    let health = round2(tax_base * args.health_rate.max(0.0) / 100.0);
    TaxResult {
        year,
        realized_gains: round2(gains),
        realized_losses: round2(losses),
        net_short_term: round2(net),
        exemption_used: round2(exemption_used),
        tax_base,
        income_tax,
        health_contribution: health,
        total_levies: round2(income_tax + health),
        disregarded_loss: round2((-net).max(0.0)),
    }
}

/// Progressive 2026 income tax on a total tax base (EUR).
pub fn income_tax_for(base: f64) -> f64 {
    let base = base.max(0.0);
    let mut tax = 0.0;
    let mut lower = 0.0;
    for (cap, rate) in TAX_BANDS_2026 {
        if base <= lower {
            break;
        }
        let upper = cap.map(|c| c.min(base)).unwrap_or(base);
        if upper > lower {
            tax += (upper - lower) * rate / 100.0;
            lower = upper;
        }
        if cap.is_none() {
            break;
        }
    }
    round2(tax)
}

/// One open position that could realize a short-term loss if sold.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HarvestCandidate {
    pub symbol: String,
    pub quantity: f64,
    pub avg_cost: f64,
    pub current_price: f64,
    pub market_value: f64,
    /// Positive number: how much loss selling the whole position realizes.
    pub unrealized_loss: f64,
    pub held_days: i64,
    pub acquired: String,
    pub short_term: bool,
    /// Loss that actually lowers this year's tax base (capped).
    pub useful_loss: f64,
    pub status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HarvestPlan {
    pub year: i32,
    pub as_of: String,
    pub sell_by: String,
    pub tax_without_harvest: TaxResult,
    pub tax_with_harvest: TaxResult,
    pub max_savings: f64,
    pub candidates: Vec<HarvestCandidate>,
    pub notes: Vec<String>,
}

/// Build a tax-loss harvesting plan from the current portfolio.
pub fn plan_harvest(
    positions: &HashMap<String, Position>,
    args: &TaxArgs,
    now: DateTime<Utc>,
) -> HarvestPlan {
    let as_of = args
        .as_of
        .as_deref()
        .and_then(|text| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok())
        .unwrap_or_else(|| now.date_naive());
    let year = args.year.unwrap_or(as_of.year());
    let deadline = NaiveDate::from_ymd_opt(year, 12, 31).unwrap_or(as_of);

    let before = calculate(args, as_of);
    let mut candidates: Vec<HarvestCandidate> = Vec::new();

    for pos in positions.values() {
        let avg_cost = pos.avg_cost.to_f64().unwrap_or(0.0);
        let current_price = pos.current_price.to_f64().unwrap_or(0.0);
        let quantity = pos.quantity.to_f64().unwrap_or(0.0);
        let pnl = pos.unrealized_pnl.to_f64().unwrap_or(0.0);
        if pnl >= 0.0 {
            continue;
        }
        let acquired = pos.first_purchased.date_naive();
        let held_days = (as_of - acquired).num_days().max(0);
        // § 9(1)(k): the period from acquisition to sale must be MORE than one
        // calendar year; the exact anniversary is still taxable.
        let short_term = !more_than_one_year(acquired, as_of);
        candidates.push(HarvestCandidate {
            symbol: pos.symbol.clone(),
            quantity,
            avg_cost,
            current_price,
            market_value: pos.market_value.to_f64().unwrap_or(0.0),
            unrealized_loss: round2(-pnl),
            held_days,
            acquired: acquired.to_string(),
            short_term,
            useful_loss: 0.0,
            status: String::new(),
        });
    }

    // Largest losses first; only short-term losses can offset short-term gains.
    candidates.sort_by(|a, b| {
        b.unrealized_loss
            .partial_cmp(&a.unrealized_loss)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut remaining_base = before.tax_base;
    for candidate in &mut candidates {
        if !candidate.short_term {
            candidate.status = format!(
                "long-term (>1 year, held {} days) - not in the taxable bucket",
                candidate.held_days
            );
            continue;
        }
        let useful = round2(candidate.unrealized_loss.min(remaining_base));
        candidate.useful_loss = useful;
        if useful <= 0.0 {
            candidate.status = if before.tax_base <= 0.0 {
                "not needed: no taxable base to reduce this year".into()
            } else {
                "not needed: tax base already covered by other losses".into()
            };
        } else if useful + 0.005 < candidate.unrealized_loss {
            candidate.status = format!(
                "partially useful: {} of {} lowers the base, excess is disregarded (no carry-forward)",
                fmt_eur(useful),
                fmt_eur(candidate.unrealized_loss)
            );
        } else {
            candidate.status = "useful: selling before the deadline lowers this year's base".into();
        }
        remaining_base = (remaining_base - useful).max(0.0);
    }

    let total_useful: f64 = candidates.iter().map(|c| c.useful_loss).sum();
    let mut after_args = args.clone();
    after_args.realized_losses += total_useful;
    let after = calculate(&after_args, as_of);
    let max_savings = round2(before.total_levies - after.total_levies);

    let mut notes = vec![
        "Informational estimate for Slovak tax residents, not tax advice - confirm with a tax advisor.".into(),
        "Only securities held one year or less (sale on or before the 1-year anniversary) are in the taxable bucket; longer-held positions are not represented.".into(),
        "Realized gains and losses must come from your broker's tax report; open positions do not count until sold.".into(),
        "Open positions are converted to EUR at the current market rate; the tax return needs the exchange rates set by the tax rules.".into(),
    ];
    if as_of > deadline {
        notes.push(format!(
            "As of {} the {year} tax year is closed; this plan applies to the next year.",
            as_of
        ));
    }
    if before.tax_base <= 0.0 {
        notes.push("No positive taxable base: harvesting losses does not save tax this year; an excess loss is disregarded (no carry-forward under § 8(2)).".into());
    }
    if args.tax_rate.is_none() {
        notes.push("Income tax uses the 2026 progressive bands 19 / 25 / 30 / 35 % stacked on other taxable income (pass tax_rate to model a flat rate).".into());
    }
    if after.disregarded_loss > 0.0 {
        notes.push(format!(
            "{} of excess loss is disregarded for this year; it cannot be carried forward.",
            fmt_eur(after.disregarded_loss)
        ));
    }
    notes.push("Assumes the security was admitted to a regulated market more than one year before sale; check admission dates for recent listings (§ 9(1)(k)).".into());
    notes.push("Health contribution is modelled at the rate supplied (16 % default, as in the press example); applicability and rate depend on your health insurer (8 % if disabled).".into());

    HarvestPlan {
        year,
        as_of: as_of.to_string(),
        sell_by: deadline.to_string(),
        tax_without_harvest: before,
        tax_with_harvest: after,
        max_savings,
        candidates,
        notes,
    }
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// True when `sale` is strictly after the one-year anniversary of `acquired`.
fn more_than_one_year(acquired: NaiveDate, sale: NaiveDate) -> bool {
    match acquired.checked_add_months(chrono::Months::new(12)) {
        Some(anniversary) => sale > anniversary,
        None => false,
    }
}

pub fn fmt_eur(value: f64) -> String {
    let sign = if value < 0.0 { "-" } else { "" };
    let abs = value.abs();
    let integer = abs.trunc() as i64;
    let cents = ((abs - integer as f64) * 100.0).round() as i64;
    let digits: String = integer.to_string();
    let mut grouped = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            grouped.push(' ');
        }
        grouped.push(ch);
    }
    format!("{sign}{grouped},{:02} EUR", cents.min(99))
}

/// Human-readable report for the MCP tool and the WebUI.
pub fn render_markdown(plan: &HarvestPlan) -> String {
    let before = &plan.tax_without_harvest;
    let after = &plan.tax_with_harvest;
    let mut md = String::new();
    md.push_str(&format!(
        "## Slovak tax estimate - tax year {} (as of {})\n\n",
        plan.year, plan.as_of
    ));
    md.push_str(&format!(
        "| | Without harvesting | With harvesting |\n|---|---:|---:|\n| Net short-term result | {} | {} |\n| Exemption used | {} | {} |\n| Tax base | {} | {} |\n| Income tax | {} | {} |\n| Health contribution | {} | {} |\n| **Total levies** | **{}** | **{}** |\n\n",
        fmt_eur(before.net_short_term), fmt_eur(after.net_short_term),
        fmt_eur(before.exemption_used), fmt_eur(after.exemption_used),
        fmt_eur(before.tax_base), fmt_eur(after.tax_base),
        fmt_eur(before.income_tax), fmt_eur(after.income_tax),
        fmt_eur(before.health_contribution), fmt_eur(after.health_contribution),
        fmt_eur(before.total_levies), fmt_eur(after.total_levies),
    ));
    md.push_str(&format!(
        "**Potential saving: {}** (sell before {}).\n\n",
        fmt_eur(plan.max_savings),
        plan.sell_by
    ));
    if plan.candidates.is_empty() {
        md.push_str("No open loss positions found in the portfolio.\n");
    } else {
        md.push_str("| Symbol | Qty | Loss | Held days | Status |\n|---|---:|---:|---:|---|\n");
        for c in &plan.candidates {
            md.push_str(&format!(
                "| {} | {:.4} | {} | {} | {} |\n",
                c.symbol,
                c.quantity,
                fmt_eur(c.unrealized_loss),
                c.held_days,
                c.status
            ));
        }
        md.push('\n');
    }
    md.push_str("Notes:\n");
    for note in &plan.notes {
        md.push_str(&format!("- {note}\n"));
    }
    md
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::Decimal;
    use rust_decimal_macros::dec;

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn position(
        symbol: &str,
        qty: Decimal,
        avg: Decimal,
        now_price: Decimal,
        acquired: &str,
    ) -> Position {
        let mut p = Position::new(symbol.into(), qty, avg, "EUR".into());
        let acquired = DateTime::parse_from_rfc3339(&format!("{acquired}T10:00:00Z"))
            .unwrap()
            .with_timezone(&Utc);
        p.first_purchased = acquired;
        p.current_price = now_price;
        p.market_value = qty * now_price;
        p.unrealized_pnl = (now_price - avg) * qty;
        p
    }

    #[test]
    fn article_example_matches() {
        // 1 980 gain, 1 000 loss, 500 exemption -> base 480, 19 % + 16 %
        let args = TaxArgs {
            realized_gains: 1980.0,
            realized_losses: 0.0,
            ..Default::default()
        };
        let before = calculate(&args, date("2026-12-23"));
        assert_eq!(before.tax_base, 1480.0);
        assert_eq!(before.income_tax, 281.2);
        assert_eq!(before.health_contribution, 236.8);
        assert_eq!(before.total_levies, 518.0);

        let mut with_loss = args.clone();
        with_loss.realized_losses = 1000.0;
        let after = calculate(&with_loss, date("2026-12-23"));
        assert_eq!(after.net_short_term, 980.0);
        assert_eq!(after.tax_base, 480.0);
        assert_eq!(after.income_tax, 91.2);
        assert_eq!(after.health_contribution, 76.8);
        assert_eq!(after.total_levies, 168.0);
        assert_eq!(round2(before.total_levies - after.total_levies), 350.0);
    }

    #[test]
    fn losses_above_gains_are_disregarded_without_carry_forward() {
        let r = calculate(
            &TaxArgs {
                realized_gains: 300.0,
                realized_losses: 500.0,
                ..Default::default()
            },
            date("2026-12-23"),
        );
        assert_eq!(r.tax_base, 0.0);
        assert_eq!(r.total_levies, 0.0);
        assert_eq!(r.disregarded_loss, 200.0);
    }

    #[test]
    fn holding_period_is_strictly_more_than_one_calendar_year() {
        assert!(!more_than_one_year(date("2025-12-23"), date("2026-12-23")));
        assert!(more_than_one_year(date("2025-12-23"), date("2026-12-24")));
        assert!(!more_than_one_year(date("2024-03-01"), date("2025-02-28")));
        assert!(more_than_one_year(date("2024-03-01"), date("2025-03-02")));

        let mut positions = HashMap::new();
        positions.insert(
            "EDGE".into(),
            position("EDGE", dec!(10), dec!(100), dec!(60), "2025-12-23"),
        );
        positions.insert(
            "OVER".into(),
            position("OVER", dec!(10), dec!(100), dec!(60), "2025-12-22"),
        );
        let plan = plan_harvest(
            &positions,
            &TaxArgs {
                realized_gains: 2000.0,
                ..Default::default()
            },
            DateTime::parse_from_rfc3339("2026-12-23T10:00:00Z")
                .unwrap()
                .with_timezone(&Utc),
        );
        let edge = plan.candidates.iter().find(|c| c.symbol == "EDGE").unwrap();
        assert!(edge.short_term, "exact anniversary is still taxable");
        let over = plan.candidates.iter().find(|c| c.symbol == "OVER").unwrap();
        assert!(!over.short_term, "one day past the anniversary is exempt");
        assert!(plan
            .notes
            .iter()
            .any(|n| n.contains("admitted to a regulated market")));
    }

    #[test]
    fn progressive_2026_income_tax_is_stacked_on_other_income() {
        let high = calculate(
            &TaxArgs {
                realized_gains: 50_000.0,
                ..Default::default()
            },
            date("2026-12-23"),
        );
        assert_eq!(high.tax_base, 49_500.0);
        // 43 983.32 * 19 % + (49 500 - 43 983.32) * 25 %
        assert_eq!(high.income_tax, 9736.0);
        assert_eq!(high.health_contribution, 7920.0);

        let stacked = calculate(
            &TaxArgs {
                realized_gains: 14_980.0,
                other_taxable_income: 43_983.32,
                ..Default::default()
            },
            date("2026-12-23"),
        );
        assert_eq!(stacked.tax_base, 14_480.0);
        // Entire securities base falls in the 25 % band.
        assert_eq!(stacked.income_tax, 3620.0);

        let flat = calculate(
            &TaxArgs {
                realized_gains: 50_000.0,
                tax_rate: Some(19.0),
                ..Default::default()
            },
            date("2026-12-23"),
        );
        assert_eq!(flat.income_tax, 9405.0);
    }

    #[test]
    fn exemption_is_capped_at_net_income() {
        let r = calculate(
            &TaxArgs {
                realized_gains: 450.0,
                ..Default::default()
            },
            date("2026-12-23"),
        );
        assert_eq!(r.exemption_used, 450.0);
        assert_eq!(r.tax_base, 0.0);
        assert_eq!(r.total_levies, 0.0);
    }

    #[test]
    fn harvest_plan_uses_short_term_losses_up_to_the_base() {
        let mut positions = HashMap::new();
        // loss 400, held 100 days -> useful
        positions.insert(
            "LOSS".into(),
            position("LOSS", dec!(10), dec!(100), dec!(60), "2026-09-01"),
        );
        // long-term loss -> not in taxable bucket
        positions.insert(
            "OLD".into(),
            position("OLD", dec!(5), dec!(100), dec!(50), "2024-01-10"),
        );
        // gain position -> not a harvest candidate
        positions.insert(
            "WIN".into(),
            position("WIN", dec!(5), dec!(10), dec!(30), "2026-01-01"),
        );

        let args = TaxArgs {
            realized_gains: 2000.0,
            ..Default::default()
        };
        let plan = plan_harvest(
            &positions,
            &args,
            DateTime::parse_from_rfc3339("2026-12-23T10:00:00Z")
                .unwrap()
                .with_timezone(&Utc),
        );
        // base before: 2000 - 500 = 1500; 400 short-term loss reduces base to 1100
        assert_eq!(plan.tax_without_harvest.tax_base, 1500.0);
        assert_eq!(plan.tax_with_harvest.tax_base, 1100.0);
        assert_eq!(plan.max_savings, 140.0); // 400 * 35 %
        let loss = plan.candidates.iter().find(|c| c.symbol == "LOSS").unwrap();
        assert!(loss.short_term);
        assert_eq!(loss.useful_loss, 400.0);
        let old = plan.candidates.iter().find(|c| c.symbol == "OLD").unwrap();
        assert!(!old.short_term);
        assert_eq!(old.useful_loss, 0.0);
        assert!(!plan.candidates.iter().any(|c| c.symbol == "WIN"));

        let md = render_markdown(&plan);
        assert!(md.contains("LOSS"));
        assert!(md.contains("Potential saving"));
        assert!(md.contains("140,00 EUR"));
    }

    #[test]
    fn empty_tax_base_means_no_saving() {
        let mut positions = HashMap::new();
        positions.insert(
            "L".into(),
            position("L", dec!(1), dec!(10), dec!(5), "2026-10-01"),
        );
        let plan = plan_harvest(
            &positions,
            &TaxArgs::default(),
            DateTime::parse_from_rfc3339("2026-12-23T10:00:00Z")
                .unwrap()
                .with_timezone(&Utc),
        );
        assert_eq!(plan.max_savings, 0.0);
        assert_eq!(plan.candidates[0].useful_loss, 0.0);
        assert!(plan.candidates[0].status.contains("not needed"));
    }

    #[test]
    fn eur_formatting_uses_slovak_style() {
        assert_eq!(fmt_eur(1980.0), "1 980,00 EUR");
        assert_eq!(fmt_eur(480.5), "480,50 EUR");
        assert_eq!(fmt_eur(-1000.0), "-1 000,00 EUR");
    }
}
