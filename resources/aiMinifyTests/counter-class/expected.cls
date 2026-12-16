USING Progress.Lang.*.
CLASS Counter:
    DEFINE PUBLIC PROPERTY Count AS INTEGER NO-UNDO
        GET.
        PRIVATE SET.
    CONSTRUCTOR PUBLIC Counter():
        Count = 0.
    END CONSTRUCTOR.
    METHOD PUBLIC INTEGER Increment(INPUT piStep AS INTEGER):
        IF piStep < 0 THEN UNDO,THROW NEW AppError("Step must not be negative", 1).
        Count = Count + piStep.
        RETURN Count.
    END METHOD.
    METHOD PUBLIC VOID Reset():
        Count = 0.
    END METHOD.
END CLASS.