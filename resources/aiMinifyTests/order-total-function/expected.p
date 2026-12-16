FUNCTION GetOrderTotal RETURNS DECIMAL(INPUT piOrderNum AS INTEGER):
    DEFINE VARIABLE dTotal AS DECIMAL NO-UNDO.
    FOR EACH OrderLine NO-LOCK WHERE
             OrderLine.OrderNum = piOrderNum:
        dTotal = dTotal + OrderLine.Qty * OrderLine.Price.
    END.
    IF dTotal > 5000 THEN dTotal = dTotal * 0.9.
    RETURN dTotal.
END FUNCTION.
MESSAGE GetOrderTotal(42) VIEW-AS ALERT-BOX.