/* formatterSettingsOverride */
/*  { "AblFormatter.blockFormatting": true}*/

PROCEDURE first.
    DEFINE INPUT PARAMETER value AS INTEGER NO-UNDO.
    MESSAGE value.
END PROCEDURE.

PROCEDURE second:
    MESSAGE "done".
END PROCEDURE.
