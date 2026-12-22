// Parse syntax trees only. Never import, resolve, compile or run the input.
import {parseSync} from 'oxc-parser';
import ts from 'typescript';
import proto from 'protobufjs';
import {createInterface} from 'node:readline';

function extract(ext, text) {
  const records = [];
  function add(kind, name, value) {
    if (records.length >= 50000) throw Error("limit");
    if (typeof name === "string" && /^[a-zA-Z][\w.-]{1,100}$/.test(name)
      && ['string','boolean','number'].includes(typeof value) && String(value).length <= 160)
      records.push(['/parsed/'+kind+'/'+name, String(value)]);
  }
  if (ext === 'proto') {
    const root = proto.parse(text, {keepCase:true}).root;
    function walk(obj) {
      for (const child of obj.nestedArray||[]) {
        for (const method of child.methodsArray||[]) add('RPC',child.name,method.name);
        for (const field of child.fieldsArray||[]) add('message',child.name,field.name);
        walk(child);
      }
    }
    walk(root);
  } else if (ext === 'ts') {
    const file = ts.createSourceFile('public.d.ts', text, ts.ScriptTarget.Latest, false);
    if (file.parseDiagnostics.length) throw Error('syntax');
    for (const node of file.statements) {
      if (!node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)) continue;
      const name = node.name?.text;
      if (!name) continue;
      if (ts.isFunctionDeclaration(node)) add('method','exports',name);
      for (const m of node.members||[]) {
        if (m.modifiers?.some(t=>[ts.SyntaxKind.PrivateKeyword,ts.SyntaxKind.ProtectedKeyword].includes(t.kind))) continue;
        if (ts.isMethodSignature(m)||ts.isMethodDeclaration(m)) add('method',name,m.name?.text);
        else if (ts.isEnumMember(m)) add('enum',name,m.initializer?.text??m.name.text);
        else if (ts.isPropertySignature(m)) add('field',name,m.name?.text);
      }
      if (node.type) {
        for (const v of node.type.types||[node.type]) {
          if (ts.isLiteralTypeNode(v)) add('choice',name,v.literal.text);
        }
      }
    }
  } else {
    const ast = parseSync('published.js',text,{sourceType:'unambiguous'});
    if (ast.errors.length) throw Error('syntax');
    const stack = [ast.program];
    while (stack.length) {
      const n=stack.pop();
      if (n.type==='Property' && !n.computed && n.value.type==='Literal') {
        const name=n.key.name||n.key.value;
        if (/model|feature|flag|experiment|capabilit|contextWindow|reasoning/i.test(name))
          add('property',name,n.value.value);
      }
      if (n.type==='CallExpression' && n.callee.type==='MemberExpression') {
        const name=n.callee.property.name;
        if (['registerCommand','command','option','flag','registerTool'].includes(name))
          add('call',name,n.arguments[0]?.value);
      }
      for (const value of Object.values(n)) {
        if (Array.isArray(value)) {for (const child of value) if(child?.type) stack.push(child);}
        else if (value?.type) stack.push(value);
      }
    }
  }
  return records;
}

for await (const line of createInterface({input:process.stdin})) {
  try {console.log(JSON.stringify(extract(...JSON.parse(line))));}
  catch {console.log('null');}
}
