import { MyFancySet } from "../utils/MyFancySet";

export enum SyntaxNodeType {
    /**
     * Two unrelated things produce a node typed "ERROR" — don't conflate them:
     *
     * 1. The ABL keyword `ERROR` (`RETURN ERROR.`) — not a parse failure, format
     *    it normally. See the `node.text.trim() !== "ERROR"` guard in
     *    AblParserHelper.getNodesWithErrors().
     * 2. A real parse failure on valid ABL — that is a grammar bug.
     *
     * For case 2 the only sanctioned behaviour is verbatim passthrough via
     * FormatterHelper.getCurrentText(), as every `case SyntaxNodeType.Error:` in
     * src/formatters/ does. Never inspect the node's content to infer what it
     * meant and rebuild formatting from it; fix the grammar upstream instead.
     * See "Top rule: parser-first triage" in AGENTS.md.
     */
    Error = "ERROR",

    AvailableExpression = "available_expression",
    Annotation = "annotation",
    CaseStatement = "case_statement",
    CaseCondition = "case_condition",
    CaseBody = "case_body",
    CaseWhenBranch = "case_when_branch",
    CaseOtherwiseBranch = "case_otherwise_branch",
    DoBlock = "do_block",
    Body = "body",
    ClassBody = "class_body",
    InterfaceBody = "interface_body",
    IfStatement = "if_statement",
    ElseStatement = "else_statement",
    AblStatement = "abl_statement",
    LogicalExpression = "logical_expression",
    WhenExpression = "when_expression",
    Definition = "definition",
    TemptableDefinition = "temp_table_definition",
    PropertyDefinition = "property_definition",
    FieldClause = "field_clause",
    FieldOption = "field_option",
    IndexClause = "index_clause",
    IndexField = "index_field",
    InputOutputStatement = "input_output_statement",
    VariableDefinition = "variable_definition",
    ParameterDefinition = "parameter_definition",
    ConstructorDefinition = "constructor_definition",
    DestructorDefinition = "destructor_definition",
    MethodStatement = "method_statement",
    FindStatement = "find_statement",
    WhereClause = "where_clause",
    UndoStatement = "undo_statement",
    AssignStatement = "assign_statement",
    NoError = "no_error",
    Assignment = "assignment",
    VariableAssignment = "variable_assignment",
    VariableTuning = "variable_tuning",
    Identifier = "identifier",
    QualifiedName = "qualified_name",
    SourceCode = "source_code",
    Argument = "argument",
    Arguments = "arguments",
    ForPhrase = "for_phrase",
    ForStatement = "for_statement",
    QueryTuning = "query_tuning",
    SortClause = "sort_clause",
    SortColumn = "sort_column",
    WhilePhrase = "while_phrase",
    ComparisonExpression = "comparison_expression",
    TernaryExpression = "ternary_expression",
    ParenthesizedExpression = "parenthesized_expression",
    AdditiveExpression = "additive_expression",
    MultiplicativeExpression = "multiplicative_expression",
    UnaryExpression = "unary_expression",
    NewExpression = "new_expression",
    BooleanLiteral = "boolean_literal",
    ElseIfStatement = "else_if_statement",
    ReturnStatement = "return_statement",
    DeleteStatement = "delete_statement",
    MessageStatement = "message_statement",
    ReleaseStatement = "release_statement",
    FunctionCallStatement = "function_call_statement",
    FunctionCallArgument = "function_call_argument",
    UsingStatement = "using_statement",
    ClassStatement = "class_statement",
    FinallyStatement = "finally_statement",
    FunctionStatement = "function_statement",
    CatchStatement = "catch_statement",
    ProcedureStatement = "procedure_statement",
    RepeatStatement = "repeat_statement",
    OnStatement = "on_statement",
    FormStatement = "form_statement",
    EnumStatement = "enum_statement",
    UpdateStatement = "update_statement",
    EnumMember = "enum_member",
    EnumDefinition = "enum_definition",
    TypeTuning = "type_tuning",
    AccessTuning = "access_tuning",
    ArrayAccess = "array_access",
    ArrayLiteral = "array_literal",
    ToPhrase = "to_phrase",
    Comment = "comment",
    PreprocessorDirective = "preprocessor_directive",
    Include = "include",
    StringLiteral = "string_literal",
    Getter = "getter",
    Setter = "setter",
    LeftParenthesis = "(",
    RightParenthesis = ")",
    LeftBracket = "[",
    RightBracket = "]",
    Label = "label",
    Parameters = "parameters",
    FunctionParameter = "function_parameter",
    ArgumentMode = "argument_mode",
    ScopeTuning = "scope_tuning",
    // arithmetic operators
    Add = "+",
    Subtract = "-",
    Multiply = "*",
    Divide = "/",
    Modulus = "%",
    EqualsSign = "=",
    Not = "NOT",
    // comparison operators
    EqualTo = "EQ",
    NotEqualTo = "NE",
    GreaterThan = "GT",
    LessThan = "LT",
    GreaterThanOrEqualTo = "GE",
    LessThanOrEqualTo = "LE",
    // assignment operators
    AssignmentOperator = "assignment_operator",

    // keywords
    SkipKeyword = "SKIP",
    WhenKeyword = "WHEN",
    ByKeyword = "BY",
    ThenKeyword = "THEN",
    ElseKeyword = "ELSE",
    AndKeyword = "AND",
    OrKeyword = "OR",
    OtherwiseKeyword = "OTHERWISE",
    FieldKeyword = "FIELD",
    IndexKeyword = "INDEX",
    LikeKeyword = "LIKE",
    FirstKeyword = "FIRST",
    LastKeyword = "LAST",
    NextKeyword = "NEXT",
    PrevKeyword = "PREV",
    WhereKeyword = "WHERE",
    ShareLockKeyword = "SHARE-LOCK",
    ExclLockKeyword = "EXCLUSIVE-LOCK",
    NoLockKeyword = "NO-LOCK",
    NoWaitKeyword = "NO-WAIT",
    NoPrefetchKeyword = "NO-PREFETCH",
    NoErrorKeyword = "NO-ERROR",
    AssignKeyword = "ASSIGN",
    EachKeyword = "EACH",
    EndKeyword = "END",
    ExtentKeyword = "EXTENT",
    IfKeyword = "IF",
    FindKeyword = "FIND",
    ForKeyword = "FOR",
    DotKeyword = ".",
    ColonKeyword = ":",
    CommaKeyword = ",",
    DefineKeyword = "DEFINE",
    DefiKeyword = "DEFI",
    DefKeyword = "DEF",
    NoUndoKeyword = "NO-UNDO",
    InputKeyword = "INPUT",
    OutputKeyword = "OUTPUT",
    InputOutputKeyword = "INPUT-OUTPUT",
    ReturnKeyword = "RETURN",
    MessageKeyword = "MESSAGE",
    ParameterKeyword = "PARAMETER",
    VariableKeyword = "VARIABLE",
    VarKeyword = "VAR",
    TableKeyword = "TABLE",
    TableHandleKeyword = "TABLE-HANDLE",
    DatasetKeyword = "DATASET",
    DatasetHandleKeyword = "DATASET-HANDLE",
    StaticKeyword = "STATIC",
    SerializeNameKeyword = "SERIALIZE-NAME",
}

export const afterThenStatements = new MyFancySet<string>([
    SyntaxNodeType.ReturnStatement,
    SyntaxNodeType.AblStatement,
    SyntaxNodeType.MessageStatement,
    SyntaxNodeType.FunctionCallStatement,
    SyntaxNodeType.AssignStatement,
    SyntaxNodeType.VariableAssignment,
    SyntaxNodeType.UndoStatement,
    SyntaxNodeType.UpdateStatement,
    SyntaxNodeType.DeleteStatement,
]);

export const definitionKeywords = new MyFancySet<string>([
    SyntaxNodeType.DefineKeyword,
    SyntaxNodeType.DefiKeyword,
    SyntaxNodeType.DefKeyword,
]);

export const dataStructureKeywords = new MyFancySet<string>([
    SyntaxNodeType.TableKeyword,
    SyntaxNodeType.TableHandleKeyword,
    SyntaxNodeType.DatasetKeyword,
    SyntaxNodeType.DatasetHandleKeyword,
]);

export const bodyBlockKeywords = new MyFancySet<string>([
    SyntaxNodeType.Body,
    SyntaxNodeType.CaseBody,
    SyntaxNodeType.ClassBody,
    SyntaxNodeType.InterfaceBody,
]);

export const parameterTypes = new MyFancySet<string>([
    SyntaxNodeType.InputKeyword,
    SyntaxNodeType.OutputKeyword,
    SyntaxNodeType.InputOutputKeyword,
    SyntaxNodeType.ReturnKeyword,
]);

export const parentheses = new MyFancySet<string>([
    SyntaxNodeType.LeftParenthesis,
    SyntaxNodeType.RightParenthesis,
]);

export const logicalKeywords = new MyFancySet<string>([
    SyntaxNodeType.AndKeyword,
    SyntaxNodeType.OrKeyword,
]);

export const variableKeywords = new MyFancySet<string>([
    SyntaxNodeType.VariableKeyword,
    SyntaxNodeType.VarKeyword,
]);
