/* formatterSettingsOverride */
/*  { "AblFormatter.blockFormatting": true}*/

CLASS C:
    METHOD PUBLIC VOID work():
        MESSAGE "Working".
        DO:
            MESSAGE "Nested".
        END.
        RETURN.
    END METHOD.
END CLASS.
