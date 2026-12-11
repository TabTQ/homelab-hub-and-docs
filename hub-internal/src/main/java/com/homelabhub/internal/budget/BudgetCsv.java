package com.homelabhub.internal.budget;

import com.homelabhub.internal.budget.BudgetModels.Expense;
import com.homelabhub.internal.budget.BudgetModels.PersonRef;
import com.homelabhub.internal.budget.BudgetModels.Settlement;
import com.homelabhub.internal.budget.BudgetModels.Share;
import com.homelabhub.internal.budget.BudgetModels.StatementView;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The same statement as the PDF, as one flat CSV table for a spreadsheet or a notebook: one row per expense and per
 * payment, amounts in rupees with two decimals, and one share column per person so a pivot needs no parsing.
 * Cells that a spreadsheet would run as a formula (=, +, -, @, tab, CR) are prefixed with a quote (CSV injection).
 */
final class BudgetCsv {

    private BudgetCsv() {}

    static String filename(LocalDate from, LocalDate to) {
        return BudgetPdf.filename(from, to).replaceAll("\\.pdf$", ".csv");
    }

    static byte[] render(StatementView full, StatementFilter filter) {
        StatementView v = filter.apply(full);
        Map<Long, String> names = new LinkedHashMap<>();
        for (PersonRef p : v.people()) {
            names.put(p.id(), p.name());
        }
        List<String> header = new ArrayList<>(List.of("type", "date", "day_set", "description", "amount_inr", "paid_by", "paid_to"));
        names.values().forEach(n -> header.add("share_" + n));
        StringBuilder out = new StringBuilder("﻿"); // BOM: Excel then reads ₹ and names as UTF-8
        row(out, header);
        for (Expense e : v.expenses()) {
            List<String> r = new ArrayList<>(List.of("expense", e.date(), String.valueOf(e.daySet()), e.name(), rupees(e.amountPaise()),
                    names.getOrDefault(e.paidBy(), "#" + e.paidBy()), ""));
            Map<Long, Long> shares = new LinkedHashMap<>();
            for (Share s : e.shares()) {
                shares.put(s.personId(), s.paise());
            }
            names.keySet().forEach(id -> r.add(shares.containsKey(id) ? rupees(shares.get(id)) : ""));
            row(out, r);
        }
        for (Settlement s : v.settlements()) {
            List<String> r = new ArrayList<>(List.of("payment", s.date(), "true", s.note() == null ? "" : s.note(), rupees(s.paise()),
                    names.getOrDefault(s.fromId(), "#" + s.fromId()), names.getOrDefault(s.toId(), "#" + s.toId())));
            names.keySet().forEach(id -> r.add(""));
            row(out, r);
        }
        return out.toString().getBytes(StandardCharsets.UTF_8);
    }

    static String rupees(long paise) {
        return BigDecimal.valueOf(paise, 2).toPlainString();
    }

    private static void row(StringBuilder out, List<String> cells) {
        for (int i = 0; i < cells.size(); i++) {
            if (i > 0) {
                out.append(',');
            }
            out.append(cell(cells.get(i)));
        }
        out.append("\r\n");
    }

    static String cell(String raw) {
        String v = raw == null ? "" : raw;
        if (!v.isEmpty() && "=+-@\t\r".indexOf(v.charAt(0)) >= 0 && !v.matches("-?\\d+(\\.\\d+)?")) {
            v = "'" + v;
        }
        if (v.contains(",") || v.contains("\"") || v.contains("\n") || v.contains("\r")) {
            v = "\"" + v.replace("\"", "\"\"") + "\"";
        }
        return v;
    }
}
