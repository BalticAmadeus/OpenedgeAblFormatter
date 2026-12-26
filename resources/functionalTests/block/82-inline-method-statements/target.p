/* formatterSettingsOverride */
/*  { "AblFormatter.blockFormatting": true}*/

CLASS C:
    METHOD PUBLIC VOID m():
        MESSAGE "Hello".
        RETURN.
    END METHOD.
    METHOD PUBLIC VOID n(): RETURN. END METHOD.
    METHOD PUBLIC VOID p():
        DEFIN VARIABLE value AS INTEGER NO-UNDO.
        RETURN.
    END METHOD.
END CLASS.
