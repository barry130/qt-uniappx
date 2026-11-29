import ts from "typescript";

function collectIconValues(expression, names) {
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    names.add(expression.text);
  } else if (ts.isConditionalExpression(expression)) {
    collectIconValues(expression.whenTrue, names);
    collectIconValues(expression.whenFalse, names);
  } else if (
    ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) || ts.isNonNullExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  ) {
    collectIconValues(expression.expression, names);
  } else if (ts.isBinaryExpression(expression)) {
    const operator = expression.operatorToken.kind;
    if (operator === ts.SyntaxKind.BarBarToken || operator === ts.SyntaxKind.QuestionQuestionToken) {
      collectIconValues(expression.left, names);
      collectIconValues(expression.right, names);
    } else if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
      collectIconValues(expression.right, names);
    }
  }
}

export function usedIcons(ast) {
  const names = new Set();
  function visit(node) {
    if (node == null || typeof node !== "object") return;
    if (node.tag === "QtIcon" || node.tag === "qt-icon") {
      for (const prop of node.props) {
        if (prop.name === "name" && prop.value != null) {
          names.add(prop.value.content);
        } else if (
          prop.name === "bind" && prop.arg?.isStatic &&
          prop.arg.content === "name" && typeof prop.exp?.content === "string"
        ) {
          const source = ts.createSourceFile(
            "icon-expression.ts", "(" + prop.exp.content + ")",
            ts.ScriptTarget.Latest, true, ts.ScriptKind.TS
          );
          const statement = source.statements[0];
          if (statement != null && ts.isExpressionStatement(statement)) {
            collectIconValues(statement.expression, names);
          }
        }
      }
    }
    if (Array.isArray(node.children)) for (const child of node.children) visit(child);
    if (Array.isArray(node.branches)) for (const branch of node.branches) visit(branch);
  }
  visit(ast);
  return names;
}

export function scriptIconMetadata(script) {
  const source = ts.createSourceFile("icon-metadata.ts", script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = new Set();
  const iconParameters = new Map();
  const isIconName = (name) => name === "icon" || /^[a-z][\w]*Icon$/.test(name);
  function visitFunctions(node) {
    if (ts.isFunctionDeclaration(node) && node.name != null) {
      const indexes = [];
      node.parameters.forEach((parameter, index) => {
        if (ts.isIdentifier(parameter.name) && isIconName(parameter.name.text)) indexes.push(index);
      });
      if (indexes.length > 0) iconParameters.set(node.name.text, indexes);
    }
    ts.forEachChild(node, visitFunctions);
  }
  function visitValues(node) {
    if (ts.isPropertyAssignment(node) &&
        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
        isIconName(node.name.text)) {
      collectIconValues(node.initializer, names);
    } else if (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) && isIconName(node.left.name.text)) {
      collectIconValues(node.right, names);
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      for (const index of iconParameters.get(node.expression.text) ?? []) {
        const argument = node.arguments[index];
        if (argument != null) collectIconValues(argument, names);
      }
    }
    ts.forEachChild(node, visitValues);
  }
  visitFunctions(source);
  visitValues(source);
  return names;
}
